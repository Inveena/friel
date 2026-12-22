$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$root=[Windows.Automation.AutomationElement]::RootElement
$base=Join-Path $env:LOCALAPPDATA Friel-W02-Beta1
function FindButton($process,$pattern){
  for($i=0;$i -lt 80;$i++){
    $c=New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$process.Id)
    $w=$root.FindFirst([Windows.Automation.TreeScope]::Children,$c)
    if($w){
      $els=$w.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
      foreach($e in $els){if($e.Current.ControlType.ProgrammaticName -in @('ControlType.Button','ControlType.CheckBox') -and $e.Current.Name.Replace('&','') -match $pattern -and $e.Current.IsEnabled){
        Write-Host $e.Current.Name
        return $e
      }}
    }
    Start-Sleep -Milliseconds 250
  }
  if($els){$els | ForEach-Object {Write-Host ($_.Current.Name | Select-Object -First 1)}}
  throw "No $pattern"
}
function PressButton($p,$pattern){
 $el=FindButton $p $pattern
 $el.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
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
$check=FindButton $p 'accept these terms'
if($check.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Current.ToggleState -ne 'Off'){throw 'Preselected consent'}
$check.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
PressButton $p '^(I Agree|Install)$'
if(!$p.WaitForExit(20000)){PressButton $p '^Close$'}
if(!$p.WaitForExit(15000) -or $p.ExitCode){throw 'Installer failed'}
$files=Get-Content -Raw windows/beta-files.json | ConvertFrom-Json
if((Get-ChildItem -File -Recurse $base).Count -ne 840){throw 'Unexpected file count'}
foreach($item in $files.psobject.Properties){
 if((Get-FileHash -LiteralPath (Join-Path $base $item.Name)).Hash -ne $item.Value){throw $item.Name}
}
Write-Host '840 files matched'
$exe=Join-Path $base 'Friel Community\Friel Community.exe'
$link=Join-Path ([Environment]::GetFolderPath('Programs')) 'Friel Community Beta 1.lnk'
if((New-Object -ComObject WScript.Shell).CreateShortcut($link).TargetPath -ne $exe){throw 'Wrong shortcut'}
$p=Start-Process $exe -ArgumentList '--check' -PassThru -Wait
if($p.ExitCode){throw 'Failed to open'}
Write-Host 'Application launched and checked its home page'
