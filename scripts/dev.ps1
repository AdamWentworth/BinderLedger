#Requires -Version 7.4
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('start', 'refresh', 'import', 'save-order', 'restore-order', 'web', 'status', 'stop')]
    [string] $Action = 'start',
    [string] $CatalogApiUrl,
    [string] $PostgresBin,
    [string] $CsvPath,
    [string] $OrderFile = (Join-Path $env:LOCALAPPDATA 'BinderLedger\collection-folder-order.json'),
    [ValidateRange(0, 2147483647)]
    [int] $ApplyCopies,
    [switch] $BuildWeb
)

$ErrorActionPreference = 'Stop'
$repository = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$client = Join-Path $repository 'apps\client'
$state = Join-Path $env:LOCALAPPDATA 'BinderLedger\collection-preview'
$cluster = Join-Path $state 'db'
$passwordFile = Join-Path $state 'postgres-password'
$apiExecutable = Join-Path $state 'binderledger-api.exe'
$gatewayScript = Join-Path $PSScriptRoot 'dev-catalog.py'
$preview = 'http://127.0.0.1:8087'
$localDatabase = 'binderledger_preview'

if (-not $PostgresBin) {
    $PostgresBin = Join-Path $state 'pgsql\bin'
    if (-not (Test-Path -LiteralPath (Join-Path $PostgresBin 'pg_ctl.exe'))) {
        $installed = Get-Command pg_ctl.exe -ErrorAction SilentlyContinue
        if ($installed) { $PostgresBin = Split-Path -Parent $installed.Source }
    }
}

function Invoke-Checked {
    param([string] $Program, [string[]] $Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE" }
}

function With-Environment {
    param([hashtable] $Values, [scriptblock] $Command)
    $original = @{}
    try {
        foreach ($key in $Values.Keys) {
            $original[$key] = [Environment]::GetEnvironmentVariable($key)
            [Environment]::SetEnvironmentVariable($key, $Values[$key])
        }
        & $Command
    } finally {
        foreach ($key in $original.Keys) {
            [Environment]::SetEnvironmentVariable($key, $original[$key])
        }
    }
}

function Get-PostgresTool {
    param([string] $Name)
    $path = Join-Path $PostgresBin "$Name.exe"
    if (-not (Test-Path -LiteralPath $path)) {
        throw "PostgreSQL tools were not found at $PostgresBin. Pass -PostgresBin or add PostgreSQL 17 to PATH."
    }
    return $path
}

function Start-Database {
    $pgCtl = Get-PostgresTool 'pg_ctl'
    New-Item -ItemType Directory -Path $state -Force | Out-Null
    if (-not (Test-Path -LiteralPath (Join-Path $cluster 'PG_VERSION'))) {
        $secret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
        Set-Content -LiteralPath $passwordFile -Value $secret -Encoding ascii
        Invoke-Checked (Get-PostgresTool 'initdb') @(
            '-D', $cluster, '-U', $localDatabase, '--pwfile', $passwordFile,
            '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C'
        )
    }

    & $pgCtl -D $cluster status *> $null
    if ($LASTEXITCODE -ne 0) {
        Invoke-Checked $pgCtl @(
            '-D', $cluster, '-l', (Join-Path $state 'postgres.log'),
            '-o', '-h 127.0.0.1 -p 55433', '-w', 'start'
        )
    }

    $secret = (Get-Content -LiteralPath $passwordFile -Raw).Trim()
    With-Environment @{ PGPASSWORD = $secret } {
        $exists = Invoke-Checked (Get-PostgresTool 'psql') @(
            '-XAt', '-h', '127.0.0.1', '-p', '55433', '-U', $localDatabase, '-d', 'postgres',
            '-c', "SELECT 1 FROM pg_database WHERE datname = 'binderledger_preview'"
        )
        if ($exists -ne '1') {
            Invoke-Checked (Get-PostgresTool 'createdb') @(
                '-h', '127.0.0.1', '-p', '55433', '-U', $localDatabase, $localDatabase
            )
        }
    }
}

function Stop-LocalListener {
    param([int] $Port, [string[]] $KnownPaths)
    $listeners = Get-NetTCPConnection -State Listen -LocalAddress '127.0.0.1' -LocalPort $Port -ErrorAction SilentlyContinue
    $listener = $listeners | Select-Object -First 1
    if (-not $listener) { return }

    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)"
    foreach ($path in $KnownPaths) {
        if ($process.ExecutablePath -eq $path -or ($process.CommandLine -and
                $process.CommandLine.Contains($path, [StringComparison]::OrdinalIgnoreCase))) {
            Stop-Process -Id $listener.OwningProcess
            Wait-Process -Id $listener.OwningProcess -Timeout 10 -ErrorAction SilentlyContinue
            return
        }
    }
    throw "Port $Port belongs to another process."
}

function Stop-Gateway {
    Stop-LocalListener 8087 @(
        $gatewayScript, (Join-Path $state 'serve-export.py'), (Join-Path $state 'serve-export-next.py')
    )
}

function Get-LocalHealth {
    $health = Invoke-RestMethod -Uri "$preview/api/health" -NoProxy -TimeoutSec 2
    if ($health.buildSha -ne 'local-dev' -or $health.database -ne 'ok') {
        throw 'The local API or database is unavailable.'
    }
    return $health
}

function Get-LocalDatabaseUrl {
    $secret = [uri]::EscapeDataString((Get-Content -LiteralPath $passwordFile -Raw).Trim())
    return "postgres://binderledger_preview:$secret@127.0.0.1:55433/binderledger_preview?sslmode=disable"
}

switch ($Action) {
    'start' {
        Start-Database
        $databaseUrl = Get-LocalDatabaseUrl
        Push-Location -LiteralPath $repository
        try {
            With-Environment @{ DATABASE_URL = $databaseUrl } {
                Invoke-Checked 'go.exe' @('run', './cmd/migrate')
            }
            $nextApi = Join-Path $state 'binderledger-api.next.exe'
            Invoke-Checked 'go.exe' @('build', '-o', $nextApi, './cmd/api')
        } finally {
            Pop-Location
        }

        $dist = Join-Path $client 'dist'
        if ($BuildWeb -or -not (Test-Path -LiteralPath (Join-Path $dist 'index.html'))) {
            Push-Location -LiteralPath $client
            try {
                With-Environment @{ EXPO_PUBLIC_API_URL = $preview; EXPO_NO_DOTENV = '1' } {
                    Invoke-Checked 'npm.cmd' @('run', 'export:web')
                }
            } finally {
                Pop-Location
            }
        }

        $python = (Get-Command python.exe).Source
        Stop-Gateway
        Stop-LocalListener 4003 @($apiExecutable)
        # Windows can retain an executable handle briefly after the process exits.
        for ($attempt = 1; ; $attempt++) {
            try {
                [System.IO.File]::Move($nextApi, $apiExecutable, $true)
                break
            } catch {
                $cause = $_.Exception.GetBaseException()
                if ($attempt -ge 20 -or ($cause -isnot [System.IO.IOException] -and
                        $cause -isnot [System.UnauthorizedAccessException])) {
                    throw
                }
                Start-Sleep -Milliseconds 250
            }
        }
        $apiOptions = @{
            FilePath = $apiExecutable
            WorkingDirectory = $state
            WindowStyle = 'Hidden'
            RedirectStandardOutput = (Join-Path $state 'api-stdout.log')
            RedirectStandardError = (Join-Path $state 'api-stderr.log')
            Environment = @{
                DATABASE_URL = $databaseUrl
                HTTP_ADDR = '127.0.0.1:4003'
                BINDERLEDGER_BUILD_SHA = 'local-dev'
                CORS_ALLOWED_ORIGINS = "$preview,http://localhost:8082,http://127.0.0.1:8082"
                CARD_IMAGE_DIR = (Join-Path $state 'card-images')
                SCAN_IMAGE_DIR = (Join-Path $state 'scan-images')
            }
        }
        Start-Process @apiOptions
        $gatewayOptions = @{
            FilePath = $python
            WorkingDirectory = $state
            WindowStyle = 'Hidden'
            ArgumentList = @('-B', ('"{0}"' -f $gatewayScript), 'serve',
                '--state', ('"{0}"' -f $state), '--dist', ('"{0}"' -f $dist),
                '--postgres-bin', ('"{0}"' -f (Split-Path -Parent (Get-PostgresTool 'psql'))))
            RedirectStandardOutput = (Join-Path $state 'web-stdout.log')
            RedirectStandardError = (Join-Path $state 'web-stderr.log')
        }
        Start-Process @gatewayOptions

        for ($attempt = 1; $attempt -le 15; $attempt++) {
            try {
                Get-LocalHealth | Out-Null
                "Local collection preview is ready at $preview/collection"
                break
            } catch {
                if ($attempt -eq 15) { throw "Local startup failed. See logs in $state" }
                Start-Sleep -Milliseconds 400
            }
        }
    }
    'refresh' {
        Get-LocalHealth | Out-Null
        $arguments = @('-B', $gatewayScript, 'refresh', '--state', $state,
            '--postgres-bin', (Split-Path -Parent (Get-PostgresTool 'psql')))
        if ($CatalogApiUrl) { $arguments += @('--origin', $CatalogApiUrl) }
        Invoke-Checked 'python.exe' $arguments
    }
    'import' {
        Get-LocalHealth | Out-Null
        if (-not $CsvPath) { throw 'Pass -CsvPath with a collection export.' }
        $sourceCsv = (Get-Item -LiteralPath $CsvPath).FullName
        Push-Location -LiteralPath $repository
        try {
            With-Environment @{ DATABASE_URL = (Get-LocalDatabaseUrl) } {
                Invoke-Checked 'go.exe' @('run', './cmd/import-collection', '-csv', $sourceCsv,
                    '-apply-copies', [string] $ApplyCopies)
            }
        } finally {
            Pop-Location
        }
    }
    'save-order' {
        Get-LocalHealth | Out-Null
        $collection = Invoke-RestMethod -Uri "$preview/api/collection" -NoProxy -TimeoutSec 5
        if (-not $collection.folders) { throw 'The collection has no folders to back up.' }
        $file = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OrderFile)
        $staged = "$file.$PID.tmp"
        @{ version = 1; folders = @($collection.folders.name) } |
            ConvertTo-Json | Set-Content -LiteralPath $staged -Encoding utf8NoBOM
        [System.IO.File]::Move($staged, $file, $true)
        "Saved folder order to $file"
    }
    'restore-order' {
        Get-LocalHealth | Out-Null
        $backup = Get-Content -LiteralPath $OrderFile -Raw | ConvertFrom-Json
        if ($backup.version -ne 1 -or $backup.folders -isnot [array] -or $backup.folders.Count -eq 0) {
            throw 'The folder order backup is invalid.'
        }
        $collection = Invoke-RestMethod -Uri "$preview/api/collection" -NoProxy -TimeoutSec 5
        $idsByName = [System.Collections.Generic.Dictionary[string,long]]::new([StringComparer]::Ordinal)
        foreach ($folder in $collection.folders) {
            $idsByName.Add($folder.name, $folder.id)
        }

        $seen = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
        $ids = @(
            foreach ($name in $backup.folders) {
                if ($name -isnot [string] -or -not $idsByName.ContainsKey($name) -or -not $seen.Add($name)) {
                    throw 'The backup contains a missing or repeated folder. Check the import before restoring.'
                }
                $idsByName[$name]
            }
            foreach ($folder in $collection.folders) {
                if (-not $seen.Contains($folder.name)) { $folder.id }
            }
        )
        $body = @{ folderIds = $ids } | ConvertTo-Json -Compress
        Invoke-RestMethod -Uri "$preview/api/collection/folders/order" -NoProxy -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 5 | Out-Null
        "Restored the order of $($backup.folders.Count) folders."
    }
    'web' {
        Get-LocalHealth | Out-Null
        Push-Location -LiteralPath $client
        try {
            With-Environment @{ EXPO_PUBLIC_API_URL = $preview; EXPO_NO_DOTENV = '1' } {
                Invoke-Checked 'npm.cmd' @('exec', '--', 'expo', 'start', '--localhost', '--port', '8082')
            }
        } finally {
            Pop-Location
        }
    }
    'status' {
        Get-LocalHealth | Out-Null
        $collection = Invoke-RestMethod -Uri "$preview/api/collection" -NoProxy -TimeoutSec 5
        $index = Join-Path $state 'catalog-media.json'
        $refreshed = if (Test-Path -LiteralPath $index) {
            (Get-Content -LiteralPath $index -Raw | ConvertFrom-Json).refreshedAt
        }
        [pscustomobject]@{
            Preview = "$preview/collection"
            Database = '127.0.0.1:55433'
            CollectionCopies = ($collection.entries | Measure-Object -Property quantity -Sum).Sum
            CatalogRefreshed = $refreshed
        }
    }
    'stop' {
        Stop-Gateway
        Stop-LocalListener 4003 @($apiExecutable)
        if (Test-Path -LiteralPath (Join-Path $cluster 'PG_VERSION')) {
            $pgCtl = Get-PostgresTool 'pg_ctl'
            & $pgCtl -D $cluster status *> $null
            if ($LASTEXITCODE -eq 0) {
                Invoke-Checked $pgCtl @('-D', $cluster, '-m', 'fast', '-w', 'stop')
            }
        }
    }
}
