# Instala o quita el arranque automático de la web de los agentes al iniciar sesión en Windows.
#   powershell -ExecutionPolicy Bypass -File scripts\arranque-windows.ps1            (instala)
#   powershell -ExecutionPolicy Bypass -File scripts\arranque-windows.ps1 -Quitar    (quita)
# Crea un acceso directo «Agentes Elevatec» en la carpeta Inicio del usuario que lanza
# scripts\arranque-windows.vbs (servidor sin ventana, salida en datos\servidor.log).
param([switch]$Quitar)

$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'Agentes Elevatec.lnk'

if ($Quitar) {
  if (Test-Path $lnk) { Remove-Item $lnk; Write-Output "Quitado: $lnk" } else { Write-Output 'No estaba instalado.' }
  exit 0
}

$vbs = Join-Path $PSScriptRoot 'arranque-windows.vbs'
if (-not (Test-Path $vbs)) { throw "No encuentro $vbs" }
$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($lnk)
$sc.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
$sc.Arguments = '"' + $vbs + '"'
$sc.WorkingDirectory = Split-Path $PSScriptRoot -Parent
$sc.Description = 'Arranca la web de los agentes de Elevatec (http://localhost:4321) sin ventana'
$sc.Save()
Write-Output "Instalado: $lnk"
