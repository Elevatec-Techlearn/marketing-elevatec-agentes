' Arranca la web de los agentes sin ventana (para el inicio de sesión de Windows).
' La salida del servidor se añade a datos\servidor.log. Si ya hay uno en marcha en el
' puerto 4321, el nuevo se cierra solo y lo apunta en el log.
' Lo instala y lo quita scripts\arranque-windows.ps1.
Option Explicit
Dim fso, shell, root, node
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))

node = shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe"
If Not fso.FileExists(node) Then node = "node"

If Not fso.FolderExists(root & "\datos") Then fso.CreateFolder(root & "\datos")
shell.CurrentDirectory = root
' 0 = sin ventana; False = no espera a que termine.
shell.Run "cmd /c """"" & node & """ src\server.ts >> datos\servidor.log 2>&1""", 0, False
