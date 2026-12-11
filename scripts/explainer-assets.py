"""原理视频的旁白和字体，由 scripts/build-explainer.mjs 调用：python explainer-assets.py voice|fonts，任务从 stdin 读 JSON。

voice：Kokoro-82M v1.1-zh 加 misaki 中文 G2P，逐条合成字幕的念法，返回每条的秒数（字幕按它排时间）。
mix：把各条旁白放到各自字幕开始后一点，合成一条 24 kHz 单声道音轨。
fonts：霞鹜文楷和思源宋体只保留用到的字，存成 woff2。

模型和字体第一次用时下载到 explainer/video/.cache/（不入库）。依赖见 scripts/explainer-requirements.txt。
"""
import json
import sys
import urllib.request
from pathlib import Path

CACHE = Path(__file__).resolve().parent.parent / "explainer" / "video" / ".cache"
FILES = {
    "kokoro-v1.1-zh.onnx": "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/kokoro-v1.1-zh.onnx",
    "voices-v1.1-zh.bin": "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/voices-v1.1-zh.bin",
    "kokoro-v1.1-zh.json": "https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh/resolve/main/config.json",
    "LXGWWenKai-Medium.ttf": "https://github.com/lxgw/LxgwWenKai/releases/download/v1.530/LXGWWenKai-Medium.ttf",
    "NotoSerifSC.ttf": "https://raw.githubusercontent.com/google/fonts/main/ofl/notoserifsc/NotoSerifSC%5Bwght%5D.ttf",
}
SAMPLE_RATE = 24_000
PEAK = 10 ** (-1 / 20)  # 峰值 -1 dBFS
LETTERS = {"G": "ʤˈi", "P": "pˈi", "T": "tˈi"}  # 念法里只留下「GPT」这几个英文字母，按字母读；别的字母会 KeyError


def fetch(name: str) -> str:
    path = CACHE / name
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        print(f"下载 {name} …", file=sys.stderr)
        part = path.with_suffix(path.suffix + ".part")
        urllib.request.urlretrieve(FILES[name], part)  # 代理走环境变量或系统设置
        part.replace(path)
    return str(path)


def voice(job: dict) -> list:
    """逐条合成，存成 dir/NN.wav，返回每条的秒数"""
    import soundfile as sf
    from kokoro_onnx import Kokoro
    from misaki import zh

    g2p = zh.ZHG2P(version="1.1", en_callable=lambda word: " ".join(LETTERS[c] for c in word))
    kokoro = Kokoro(fetch("kokoro-v1.1-zh.onnx"), fetch("voices-v1.1-zh.bin"), vocab_config=fetch("kokoro-v1.1-zh.json"))
    Path(job["dir"]).mkdir(parents=True, exist_ok=True)
    seconds = []
    for i, text in enumerate(job["lines"]):
        phonemes, _ = g2p(text)
        audio, rate = kokoro.create(phonemes, voice=job["voice"], speed=job["speed"], is_phonemes=True)
        assert rate == SAMPLE_RATE
        sf.write(Path(job["dir"]) / f"{i:02}.wav", audio, SAMPLE_RATE, subtype="FLOAT")
        seconds.append(round(len(audio) / SAMPLE_RATE + 0.005, 2))  # 向上取到 0.01 秒
    return seconds


def mix(job: dict) -> dict:
    """把 dir/NN.wav 依次放到 starts[NN] 秒，峰值归一到 -1 dBFS，写成 out"""
    import numpy as np
    import soundfile as sf

    track = np.zeros(round(job["duration"] * SAMPLE_RATE), dtype=np.float32)
    for i, start in enumerate(job["starts"]):
        audio, _ = sf.read(Path(job["dir"]) / f"{i:02}.wav", dtype="float32")
        at = round(start * SAMPLE_RATE)
        if at + len(audio) > len(track):
            raise SystemExit(f"第 {i + 1} 条旁白超出片尾")
        track[at:at + len(audio)] += audio
    track *= PEAK / max(1e-9, float(np.abs(track).max()))
    sf.write(job["out"], track, SAMPLE_RATE, subtype="PCM_16")
    return {"seconds": len(track) / SAMPLE_RATE}


def fonts(job: dict) -> list:
    from fontTools import subset

    out = []
    for name, source in (("wenkai", "LXGWWenKai-Medium.ttf"), ("serif", "NotoSerifSC.ttf")):
        options = subset.Options()
        options.flavor = "woff2"
        options.layout_features = ["*"]
        font = subset.load_font(fetch(source), options)
        subsetter = subset.Subsetter(options)
        subsetter.populate(text=job["text"])
        subsetter.subset(font)
        path = Path(job["dir"]) / f"{name}.woff2"
        subset.save_font(font, str(path), options)
        out.append({"file": path.name, "bytes": path.stat().st_size})
    return out


if __name__ == "__main__":
    task = {"voice": voice, "mix": mix, "fonts": fonts}[sys.argv[1]]
    result = task(json.loads(sys.stdin.buffer.read().decode("utf-8")))
    sys.stdout.write(json.dumps(result) + "\n")
