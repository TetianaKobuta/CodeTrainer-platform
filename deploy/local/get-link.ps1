# Шукає в журналі Cloudflare публічне посилання на сайт і показує його.
$compose = Join-Path $PSScriptRoot "docker-compose.yml"
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$url = $null
for ($i = 0; $i -lt 60 -and -not $url; $i++) {
    $log = (docker compose -f $compose logs tunnel 2>&1) | Out-String
    $found = [regex]::Matches($log, 'https://(?!api\.)[a-z0-9-]+\.trycloudflare\.com')
    if ($found.Count -gt 0) { $url = $found[$found.Count - 1].Value } else { Start-Sleep -Seconds 2 }
}
if (-not $url) {
    Write-Host "Не вдалося отримати посилання. Сайт на цьому комп'ютері: http://localhost:8080"
    Write-Host "Спробуйте ще раз запустити start.bat через хвилину."
    exit 1
}
Set-Content -Path (Join-Path $root "link.txt") -Value $url -Encoding UTF8
Write-Host ""
Write-Host "========================================================"
Write-Host "  Посилання на сайт (можна надсилати іншим):"
Write-Host "  $url"
Write-Host "========================================================"
Write-Host "  (посилання також збережено у файлі link.txt)"
Write-Host ""
Write-Host "Нове посилання починає працювати приблизно через хвилину. Чекаю 60 секунд..."
Start-Sleep -Seconds 60
Start-Process $url
