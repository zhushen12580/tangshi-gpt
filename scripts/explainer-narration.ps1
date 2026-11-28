$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
$streamType = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1
} | Select-Object -First 1
$asTask = $asTask.MakeGenericMethod($streamType)
$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
try {
    $voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices |
        Where-Object Language -eq 'zh-CN' | Select-Object -First 1
    if (-not $voice) { throw 'Install a Simplified Chinese (zh-CN) text-to-speech voice in Windows Settings.' }
    $synth.Voice = $voice
    $lines = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($args[0])) | ConvertFrom-Json
    $clips = foreach ($line in $lines) {
        $task = $asTask.Invoke($null, @($synth.SynthesizeTextToStreamAsync($line)))
        $audio = $task.GetAwaiter().GetResult()
        $buffer = New-Object IO.MemoryStream
        try {
            [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($audio).CopyTo($buffer)
            [Convert]::ToBase64String($buffer.ToArray())
        } finally {
            $buffer.Dispose()
            $audio.Dispose()
        }
    }
    ConvertTo-Json -InputObject @($clips) -Compress
} finally {
    $synth.Dispose()
}
