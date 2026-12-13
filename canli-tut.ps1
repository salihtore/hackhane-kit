# Bekçiyi canlı tutar: bekci.pid'deki süreç yoksa ve kazı sürüyorsa bekci.mjs'i yeniden başlatır.
# Windows Zamanlanmış Görevi 3 dakikada bir çağırır. Bekçi çökse ya da bilgisayar yeniden başlasa bile kurtarır.
$ErrorActionPreference = 'SilentlyContinue'
$dir = 'C:\Users\ASUS\Desktop\hackhane-kit-master'
Set-Location $dir
$logFile = Join-Path $dir 'veri\canli-tut.log'
function Log($m) { Add-Content $logFile ("{0} {1}" -f (Get-Date -Format HH:mm:ss), $m) }

# Kazı 04:00'te biter; 04:15'ten sonra görev kendini devre dışı bırakır.
if ((Get-Date).Hour -ge 4 -and (Get-Date).Minute -ge 15 -and (Get-Date).Hour -lt 12) {
  Log 'kazı bitti, görev devre dışı'
  schtasks /Change /TN 'HackhaneCanliTut' /DISABLE | Out-Null
  return
}

$pidFile = Join-Path $dir 'veri\bekci.pid'
$alive = $false
if (Test-Path $pidFile) {
  $procId = (Get-Content $pidFile).Trim()
  if ($procId -and (Get-Process -Id $procId -ErrorAction SilentlyContinue)) { $alive = $true }
}
if (-not $alive) {
  $node = (Get-Command node).Source
  $p = Start-Process -FilePath $node -ArgumentList 'bekci.mjs' -WorkingDirectory $dir -WindowStyle Hidden -PassThru
  Log ("bekçi yeniden başlatıldı (pid {0})" -f $p.Id)
}
