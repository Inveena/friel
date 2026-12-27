$ErrorActionPreference = 'Stop'
$nsis = "C:\Program Files (x86)\NSIS\makensis.exe"
if (!(Test-Path $nsis)) {
    choco install nsis --version=3.11 -y --no-progress
    if ($LASTEXITCODE) {throw 'NSIS installation failed'}
}
& $nsis /VERSION
if ($LASTEXITCODE) {throw 'Missing installer compiler'}
mkdir bundle
Copy-Item 'C:\FrielQA\Friel Community' bundle -Recurse
Copy-Item windows/Notices bundle -Recurse
Copy-Item 'windows/Microsoft terms.txt' .
Copy-Item 'windows/Microsoft terms.txt' bundle
Copy-Item windows/SetupGuide.txt bundle/Readme.txt
Copy-Item windows/setup.nsi .
$hashes=@{}
$dir=(Resolve-Path bundle).Path
Get-ChildItem -Recurse -File bundle -Force | ForEach-Object {
    $path=$_.FullName.Substring($dir.Length+1).Replace('\','/')
    if ($hashes.ContainsKey($path)) {throw 'Duplicate path'}
    $hashes[$path]=(Get-FileHash -LiteralPath $_.FullName).Hash
}
$hashes | ConvertTo-Json | Set-Content windows/installed-files.json
& $nsis /V2 setup.nsi
if ($LASTEXITCODE) {throw 'Failed to package installer'}
$installer='Friel-Community-1.0.0-Windows-x64.exe'
if ((Get-AuthenticodeSignature $installer).Status -ne 'NotSigned') {throw 'Unexpected installer identity'}
$sha=(Get-FileHash $installer).Hash
Write-Host "$installer unsigned $((Get-Item $installer).Length) bytes SHA256 $sha"
Copy-Item $installer setup.exe
if ((Get-FileHash setup.exe).Hash -ne $sha) {throw 'Installer changed'}
