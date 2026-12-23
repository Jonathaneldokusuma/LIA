$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $speaker.SelectVoice('Microsoft Zira Desktop')
    $speaker.Rate = -1
    $speaker.SetOutputToWaveFile($env:LIA_VOICE_INPUT)
    $speaker.Speak($env:LIA_VOICE_TEXT)
} finally {
    $speaker.Dispose()
}
