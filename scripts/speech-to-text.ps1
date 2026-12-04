param([int]$OwnerPid, [string]$StopFile, [int]$MaxSeconds = 60, [string]$WaveFile)
# Speech-to-text helper for the widget (Windows built-in System.Speech, dictation grammar).
# Prints one JSON object per line to stdout:
#   {"type":"ready","culture":"zh-CN"}
#   {"type":"hypothesis","text":"..."}                       partial result while speaking
#   {"type":"final","text":"...","confidence":0.87}          a finished utterance
#   {"type":"error","message":"..."}                         startup failure or interrupted input
# Exits when the stop file appears, when the owner process is gone, after MaxSeconds,
# or when recognition ends by itself (microphone unplugged / grabbed by another app).
# -WaveFile is used by the self-test only: it feeds a file instead of the microphone.
# Kept ASCII-only on purpose: the source is embedded into an encoded PowerShell command.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # no "preparing modules" progress records on stderr
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$OutputEncoding = [Console]::OutputEncoding

function Write-Event($payload) {
  [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}

$engine = $null
try {
  # Keep a process handle: a crashed parent must not leave a helper holding the microphone.
  $owner = [System.Diagnostics.Process]::GetProcessById($OwnerPid)
  Add-Type -AssemblyName System.Speech
  $recognizers = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
  if ($recognizers.Count -eq 0) { throw 'No speech recognizer is installed on this system.' }

  # Prefer a Chinese recognizer (the widget speaks Chinese), then the UI language, then any.
  $uiLanguage = [System.Globalization.CultureInfo]::CurrentUICulture.TwoLetterISOLanguageName
  $chosen = $recognizers | Where-Object { $_.Culture.Name -eq 'zh-CN' } | Select-Object -First 1
  if (-not $chosen) { $chosen = $recognizers | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq 'zh' } | Select-Object -First 1 }
  if (-not $chosen) { $chosen = $recognizers | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq $uiLanguage } | Select-Object -First 1 }
  if (-not $chosen) { $chosen = $recognizers[0] }

  $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine -ArgumentList @(,$chosen)
  $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  if ($WaveFile) { $engine.SetInputToWaveFile($WaveFile) } else { $engine.SetInputToDefaultAudioDevice() }
  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(700)
  $engine.BabbleTimeout = [TimeSpan]::FromSeconds(20)

  $null = Register-ObjectEvent -InputObject $engine -EventName SpeechRecognized -SourceIdentifier VoiceFinal
  $null = Register-ObjectEvent -InputObject $engine -EventName SpeechHypothesized -SourceIdentifier VoiceHypothesis
  $null = Register-ObjectEvent -InputObject $engine -EventName RecognizeCompleted -SourceIdentifier VoiceCompleted
  $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
  Write-Event @{ type = 'ready'; culture = $chosen.Culture.Name }

  $deadline = (Get-Date).AddSeconds($MaxSeconds)
  $finished = $false
  while (-not $finished -and (Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $StopFile) -and -not $owner.HasExited) {
    # Wait-Event lets subscribed .NET events reach the PowerShell event queue.
    $queued = Wait-Event -Timeout 0.25
    while ($queued) {
      $name = $queued.SourceIdentifier
      if ($name -eq 'VoiceFinal') {
        $result = $queued.SourceEventArgs.Result
        Write-Event @{ type = 'final'; text = $result.Text; confidence = [math]::Round($result.Confidence, 2) }
      } elseif ($name -eq 'VoiceHypothesis') {
        Write-Event @{ type = 'hypothesis'; text = $queued.SourceEventArgs.Result.Text }
      } else {
        # RecognizeAsync ended on its own (microphone unplugged / busy, or the test file ran out).
        $failure = $queued.SourceEventArgs.Error
        if ($failure) { Write-Event @{ type = 'error'; message = ('Speech input stopped unexpectedly: ' + $failure.Message) } }
        $finished = $true
      }
      Remove-Event -EventIdentifier $queued.EventIdentifier
      if ($finished) { break }
      $queued = Wait-Event -Timeout 0.02
    }
  }
} catch {
  Write-Event @{ type = 'error'; message = $_.Exception.Message }
} finally {
  try { if ($engine) { $engine.RecognizeAsyncCancel() } } catch {}
  foreach ($id in 'VoiceFinal', 'VoiceHypothesis', 'VoiceCompleted') {
    Unregister-Event -SourceIdentifier $id -ErrorAction SilentlyContinue
  }
  try { if ($engine) { $engine.Dispose() } } catch {}
}
