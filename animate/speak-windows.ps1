# Usage: powershell -File animate\speak-windows.ps1 <lines.json> <folder> [voice]
# Speaks every line with a voice that is part of Windows, as <folder>\01.wav, 02.wav and so on.
param([string]$lines, [string]$folder, [string]$voice = 'Mark')
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$wait = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
function Wait-For($job, $type) { $t = $wait.MakeGenericMethod($type).Invoke($null, @($job)); [void]$t.Wait(20000); $t.Result }
$s = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$s.Voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.DisplayName -like "*$voice*" } | Select-Object -First 1
New-Item -ItemType Directory -Force $folder | Out-Null; $n = 0
foreach ($line in (Get-Content $lines -Raw -Encoding UTF8 | ConvertFrom-Json)) {
    $n++; $stream = Wait-For ($s.SynthesizeTextToStreamAsync($line.text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
    $r = New-Object Windows.Storage.Streams.DataReader ($stream.GetInputStreamAt(0)); [void](Wait-For ($r.LoadAsync([uint32]$stream.Size)) ([uint32]))
    $b = New-Object byte[] $stream.Size; $r.ReadBytes($b); [IO.File]::WriteAllBytes((Join-Path (Resolve-Path $folder) ('{0:00}.wav' -f $n)), $b)
}
"$n lines, voice $($s.Voice.DisplayName)"
