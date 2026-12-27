# nap_va_chay.ps1 - Bien dich, nap firmware QKD-3 (3 che do) vao NUCLEO-F411RE, roi chay.
# Dat file nay trong D:\QKD-3\qkd3_3mode\
#
# Cach dung (PowerShell, trong thu muc qkd3_3mode):
#   .\nap_va_chay.ps1                     nap, roi chay doc lap bang nut B1 (khong can PC)
#   .\nap_va_chay.ps1 -Chay demo          nap, roi chay tu PC, cham 10 lan, hien trang thai
#   .\nap_va_chay.ps1 -Chay day-du        nap, roi chay tu PC du 7 kich ban (lay so lieu)
#   .\nap_va_chay.ps1 -Oled               bat man OLED (can thu vien U8g2)
#   .\nap_va_chay.ps1 -Cong COM5          doi cong COM (mac dinh COM7)
#   .\nap_va_chay.ps1 -KhongNap -Chay demo   chi chay, khong bien dich/nap lai

param(
    [ValidateSet("nut", "demo", "day-du")] [string]$Chay = "nut",
    [string]$Cong = "COM7",
    [switch]$Oled,
    [switch]$KhongNap
)
$ErrorActionPreference = "Stop"
$goc = $PSScriptRoot
$sk  = Join-Path $goc "firmware\qkd3_arduino"
$ino = Join-Path $sk "qkd3_arduino.ino"

if (-not $KhongNap) {
    # 1. Tim arduino-cli di kem Arduino IDE va STM32_Programmer_CLI
    $cli = (Get-ChildItem "C:\Program Files\Arduino IDE", "$env:LOCALAPPDATA\Programs\Arduino IDE" `
            -Recurse -Filter arduino-cli.exe -ErrorAction SilentlyContinue | Select-Object -First 1).FullName
    if (-not $cli) { throw "Khong tim thay arduino-cli.exe (Arduino IDE chua cai?)" }
    $prog = "C:\Program Files\STMicroelectronics\STM32Cube\STM32CubeProgrammer\bin"
    if (Test-Path $prog) { $env:Path += ";$prog" }

    # 2. Bat/tat man OLED trong file .ino
    $muc = if ($Oled) { 1 } else { 0 }
    $txt = [IO.File]::ReadAllText($ino).TrimStart([char]0xFEFF) -replace '#define CO_OLED [01]', "#define CO_OLED $muc"
    [IO.File]::WriteAllText($ino, $txt, (New-Object System.Text.UTF8Encoding($false)))   # UTF-8 khong BOM
    if ($Oled) { & $cli lib install U8g2 | Out-Null }
    Write-Host "== Bien dich (CO_OLED = $muc) ==" -ForegroundColor Cyan

    # 3. Bien dich
    & $cli compile --fqbn "STMicroelectronics:stm32:Nucleo_64:pnum=NUCLEO_F411RE" --output-dir "$sk\build" $sk
    if ($LASTEXITCODE -ne 0) { throw "Bien dich loi" }
    $bin = (Get-ChildItem "$sk\build" -Filter *.bin | Select-Object -First 1).FullName

    # 4. Nap
    Write-Host "== Nap $bin ==" -ForegroundColor Cyan
    STM32_Programmer_CLI -c port=SWD mode=UR reset=HWrst -w $bin 0x08000000 -v -rst
    if ($LASTEXITCODE -ne 0) { throw "Nap loi: rut cam lai cap USB roi chay lai" }
    Write-Host "Nap xong: chi den DO sang." -ForegroundColor Green
    Start-Sleep -Seconds 2
}

# 5. Chay
switch ($Chay) {
    "nut" {
        Write-Host ""
        Write-Host "CHAY DOC LAP BANG NUT B1 (nut xanh tren kit):" -ForegroundColor Yellow
        Write-Host "  Giu B1 > 1 s : doi toc do NHANH (10 ms/mau) <-> CHAM (100 ms/mau)"
        Write-Host "  Nhan B1      : chay kich ban tiep theo S1 -> S7"
        Write-Host "  LD2 tat = nguong don, LD2 sang = hysteresis"
        Write-Host "  Ket qua: Serial Monitor 115200, hoac man OLED neu co"
    }
    "demo"   { Push-Location (Join-Path $goc "python"); try { python host.py --cong $Cong --tat-ca --demo } finally { Pop-Location } }
    "day-du" { Push-Location (Join-Path $goc "python"); try { python host.py --cong $Cong --tat-ca } finally { Pop-Location } }
}
