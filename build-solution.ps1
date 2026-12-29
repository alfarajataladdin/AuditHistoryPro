$ErrorActionPreference = "Stop"

# 1. Build PCF component
npm run refreshTypes
if ($LASTEXITCODE -ne 0) { throw "refreshTypes failed (exit $LASTEXITCODE)." }

npm run build
if ($LASTEXITCODE -ne 0) { throw "PCF build failed (exit $LASTEXITCODE)." }

# 2. Initialize Solution project if not already created
$solDir = Join-Path $PSScriptRoot "Solutions\ALFA_AuditHistoryPro_Solution"
if (-not (Test-Path $solDir)) {
    New-Item -ItemType Directory -Path $solDir -Force | Out-Null
    Push-Location $solDir
    pac solution init --publisher-name ALFA --publisher-prefix alfa
    if ($LASTEXITCODE -ne 0) { throw "pac solution init failed." }
    pac solution add-reference --path "..\.."
    if ($LASTEXITCODE -ne 0) { throw "pac solution add-reference failed." }
    Pop-Location
}

# 3. Build Unmanaged & Managed ZIPs
Push-Location $solDir
try {
    dotnet build -c Debug
    if ($LASTEXITCODE -ne 0) { throw "Debug (Unmanaged) dotnet build failed." }

    dotnet build -c Release
    if ($LASTEXITCODE -ne 0) { throw "Release (Managed) dotnet build failed." }
}
finally {
    Pop-Location
}

$unmanaged = Get-ChildItem "$solDir\bin\Debug\*.zip" -ErrorAction SilentlyContinue | Select-Object -First 1
$managed   = Get-ChildItem "$solDir\bin\Release\*.zip" -ErrorAction SilentlyContinue | Select-Object -First 1

if (-not $unmanaged -or -not $managed) {
    throw "Expected solution ZIPs were not generated in bin\Debug and bin\Release."
}

# 4. Verify Controls folder was actually packed
Add-Type -AssemblyName System.IO.Compression.FileSystem
foreach ($zip in @($unmanaged, $managed)) {
    $archive = [System.IO.Compression.ZipFile]::OpenRead($zip.FullName)
    try {
        $entries = $archive.Entries.FullName
        if (-not ($entries | Where-Object { $_ -like "Controls/*bundle.js" })) {
            throw "EMPTY PACKAGE DETECTED in $($zip.Name): missing Controls/*/bundle.js."
        }
        Write-Host "VERIFIED: $($zip.FullName) ($($entries.Count) entries)" -ForegroundColor Green
    }
    finally {
        $archive.Dispose()
    }
}