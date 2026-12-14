param([switch]$Versioned)
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw 'The Windows x64 .NET Framework C# compiler is required.' }
$bin = Join-Path $PSScriptRoot 'bin'
if ($Versioned) { $bin = Join-Path $bin '0.1.3' }
[void][System.IO.Directory]::CreateDirectory($bin)
$common = @('/nologo', '/platform:x64', '/codepage:65001', '/optimize+', '/warnaserror+', '/r:System.Web.Extensions.dll',
    '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Runtime.Serialization.dll')
$sources = @(Get-ChildItem (Join-Path $PSScriptRoot 'src') -Filter *.cs | ForEach-Object FullName)
& $compiler @common /target:winexe "/out:$bin\BindforgeRecorder.exe" /main:Bindforge.Program @sources
if ($LASTEXITCODE) { throw 'Recorder build failed' }
& $compiler @common /target:exe "/out:$bin\RecorderTests.exe" /main:Bindforge.Tests @sources (Join-Path $PSScriptRoot 'tests\Tests.cs')
if ($LASTEXITCODE) { throw 'Test build failed' }
& $compiler @common /target:exe "/out:$bin\FocusTests.exe" (Join-Path $PSScriptRoot 'src\Capture.cs') (Join-Path $PSScriptRoot 'src\Session.cs') (Join-Path $PSScriptRoot 'tests\FocusTests.cs')
if ($LASTEXITCODE) { throw 'Focus test build failed' }
