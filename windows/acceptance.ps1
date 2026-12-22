$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$root=[Windows.Automation.AutomationElement]::RootElement
$base=Join-Path $env:LOCALAPPDATA Friel-Build20-Beta2
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class TestDialog {
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr parent, int id);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr handle);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr handle, int msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr handle, int msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr handle, StringBuilder text, int count);
}
'@
function PressButton($p,$pattern){
  for($i=0;$i -lt 80;$i++){
    $p.Refresh()
    $h=$p.MainWindowHandle
    if ($h -ne [IntPtr]::Zero){
      foreach ($id in 1,2) {
        $b=[TestDialog]::GetDlgItem($h,$id)
        $name=New-Object System.Text.StringBuilder 128
        [void][TestDialog]::GetWindowText($b,$name,128)
        if ($name.ToString().Replace('&','') -match $pattern -and [TestDialog]::IsWindowVisible($b) -and [TestDialog]::IsWindowEnabled($b)) {
          Write-Host "Testing $name"
          if(![TestDialog]::PostMessage($b,245,[IntPtr]::Zero,[IntPtr]::Zero)){throw 'Button failed'}
          return
        }
      }
    }
    Start-Sleep -Milliseconds 250
  }
  throw "No $pattern"
}
function RequireEmpty {
 if(Test-Path $base){throw 'Files installed without consent'}
}
RequireEmpty
$p=Start-Process .\setup.exe -ArgumentList '/S' -Wait -PassThru
RequireEmpty
$p=Start-Process .\setup.exe -PassThru
PressButton $p '^Cancel$'
if(!$p.WaitForExit(10000)){throw 'Cancel failed'}
RequireEmpty
Write-Host 'Silent and cancelled installations left no application'
$p=Start-Process .\setup.exe -PassThru
$check=$null
for ($i=0;$i -lt 80 -and !$check;$i++) {
  $p.Refresh()
  if ($p.MainWindowHandle -ne [IntPtr]::Zero) {
    $w=[Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
    $els=$w.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
    $check=$els | Where-Object {$_.Current.Name -like 'I accept these terms*'} | Select-Object -First 1
  }
  Start-Sleep -Milliseconds 200
}
if (!$check){throw 'No consent checkbox'}
$cb=[IntPtr]$check.Current.NativeWindowHandle
if ($cb -eq [IntPtr]::Zero -or [TestDialog]::SendMessage($cb,240,[IntPtr]::Zero,[IntPtr]::Zero) -ne [IntPtr]::Zero){throw 'Checkbox missing or preselected'}
if ([TestDialog]::IsWindowEnabled([TestDialog]::GetDlgItem($p.MainWindowHandle,1))){throw 'Can proceed without consent'}
[void][TestDialog]::SendMessage($cb,245,[IntPtr]::Zero,[IntPtr]::Zero)
PressButton $p '^(I Agree|Install)$'
if(!$p.WaitForExit(20000)){PressButton $p '^Close$'}
if(!$p.WaitForExit(15000) -or $p.ExitCode){throw 'Installer failed'}
$files=Get-Content -Raw windows/beta-files.json | ConvertFrom-Json
$count=@($files.psobject.Properties).Count
if($count -lt 840 -or (Get-ChildItem -File -Recurse $base).Count -ne $count){throw 'Unexpected file count'}
foreach($item in $files.psobject.Properties){
 if((Get-FileHash -LiteralPath (Join-Path $base $item.Name)).Hash -ne $item.Value){throw $item.Name}
}
Write-Host "$count files matched"
$exe=Join-Path $base 'Friel Community\Friel Community.exe'
$link=Join-Path ([Environment]::GetFolderPath('Programs')) 'Friel Community Beta 2.lnk'
if((New-Object -ComObject WScript.Shell).CreateShortcut($link).TargetPath -ne $exe){throw 'Wrong shortcut'}
$p=Start-Process $exe -ArgumentList '--check' -PassThru -Wait
if($p.ExitCode){throw 'Failed to open'}
Write-Host 'Application launched and checked its home page'
