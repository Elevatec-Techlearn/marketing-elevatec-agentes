# Instala o quita el arranque automático de la web de los agentes al iniciar sesión en Windows.
#   powershell -ExecutionPolicy Bypass -File scripts\arranque-windows.ps1            (instala)
#   powershell -ExecutionPolicy Bypass -File scripts\arranque-windows.ps1 -Quitar    (quita)
# Crea la tarea programada «Agentes Elevatec» (al iniciar sesión, sin permisos de administrador)
# que lanza scripts\arranque-windows.vbs: servidor sin ventana, salida en datos\servidor.log.
# No usa la carpeta Inicio porque Windows retrasa esos programas uno o dos minutos tras entrar.
param([switch]$Quitar)

$name = 'Agentes Elevatec'
# Versión anterior: acceso directo en la carpeta Inicio.
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Agentes Elevatec.lnk'
if (Test-Path $lnk) { Remove-Item $lnk; Write-Output "Quitado el acceso directo antiguo: $lnk" }

if ($Quitar) {
  if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    Write-Output "Quitada la tarea programada «$name»."
  } else { Write-Output 'La tarea programada no estaba instalada.' }
  exit 0
}

$vbs = Join-Path $PSScriptRoot 'arranque-windows.vbs'
if (-not (Test-Path $vbs)) { throw "No encuentro $vbs" }
$user = "$env:USERDOMAIN\$env:USERNAME"
$action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\wscript.exe') -Argument "`"$vbs`"" -WorkingDirectory (Split-Path $PSScriptRoot -Parent)
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Arranca la web de los agentes de Elevatec (http://localhost:4321) al iniciar sesión' -Force | Out-Null
Write-Output "Instalada la tarea programada «$name»: arranca el servidor al iniciar sesión."
