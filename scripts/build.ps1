param(
    [switch]$Verify
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repoRoot = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $repoRoot 'data'
$srcDir = Join-Path $repoRoot 'src'
$manifestPath = Join-Path $repoRoot 'manifest.json'

$invariant = [System.Globalization.CultureInfo]::InvariantCulture

function Parse-Double([string]$text) {
    $out = 0.0
    if ([double]::TryParse($text, [System.Globalization.NumberStyles]::Float, $invariant, [ref]$out)) {
        return $out
    }
    return [double]::NaN
}

function Format-Num([double]$v) {
    return $v.ToString($invariant)
}

function Load-LegacyCsv([string]$path, [string]$kind, [System.Collections.Generic.List[string]]$warnings) {
    $lines = [System.IO.File]::ReadAllLines($path, [System.Text.Encoding]::UTF8)
    $expected = if ($kind -eq 'Compression') { 'Type,D,L,d,Fmax,Pmax,Pi,k,SolidLength' } else { 'Type,D,L,d,Fmax,Pmax,Pi,k' }
    if ($lines.Length -lt 2 -or $lines[0].TrimStart([char]0xFEFF) -ne $expected) {
        throw "CSV header mismatch: $path"
    }
    $expectedCols = if ($kind -eq 'Compression') { 9 } else { 8 }
    $items = New-Object System.Collections.Generic.List[object]
    for ($i = 1; $i -lt $lines.Length; $i++) {
        $line = $lines[$i]
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        $c = $line.Split(',')
        if ($c.Length -ne $expectedCols -or [string]::IsNullOrWhiteSpace($c[0])) {
            throw "Invalid column count in $path line $($i + 1)"
        }
        $n = @()
        for ($j = 1; $j -lt $c.Length; $j++) { $n += (Parse-Double $c[$j]) }
        $invalid = $false
        foreach ($v in $n) {
            if ([double]::IsNaN($v) -or [double]::IsInfinity($v) -or $v -lt 0) { $invalid = $true; break }
        }
        if (-not $invalid) {
            if ($n[0] -le 0 -or $n[1] -le 0 -or $n[2] -le 0 -or $n[6] -le 0) { $invalid = $true }
            if ($kind -eq 'Compression' -and ($n[5] -ne 0 -or $n[7] -ge $n[1])) { $invalid = $true }
        }
        if ($invalid) {
            $warnings.Add("$path line $($i + 1): $line")
            continue
        }
        $type = $c[0]
        $hookForm = if ($type.StartsWith('B', [System.StringComparison]::Ordinal)) { 'B' } elseif ($kind -eq 'Tension') { 'A' } else { '-' }
        $solid = if ($kind -eq 'Compression') { $n[7] } else { 0.0 }
        $model = "$type$(Format-Num $n[0])-$(Format-Num $n[1])"
        $items.Add([pscustomobject]@{
            Model           = $model
            Type            = $type
            Kind            = $kind
            HookForm        = $hookForm
            Material        = 'SWP-A'
            Range           = 'Standard'
            D               = $n[0]
            NominalDiameter = $n[0]
            InnerReference  = $false
            L               = $n[1]
            Wire            = $n[2]
            Fmax            = $n[3]
            Pmax            = $n[4]
            Pi              = $n[5]
            K               = $n[6]
            SolidLength     = $solid
        })
    }
    if ($items.Count -eq 0) { throw "No rows loaded from $path" }
    return $items
}

function Load-CatalogCsv([string]$path) {
    $lines = [System.IO.File]::ReadAllLines($path, [System.Text.Encoding]::UTF8)
    $expected = 'Type,NominalDiameter,OuterDiameter,Length,Wire,Fmax,Pmax,Pi,K,SolidLength,Kind,Material,Range,Form,Source'
    if ($lines.Length -lt 2 -or $lines[0].TrimStart([char]0xFEFF) -ne $expected) {
        throw "Catalog CSV header mismatch: $path"
    }
    $items = New-Object System.Collections.Generic.List[object]
    $seen = New-Object System.Collections.Generic.HashSet[string]
    for ($i = 1; $i -lt $lines.Length; $i++) {
        $line = $lines[$i]
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        $c = $line.Split(',')
        if ($c.Length -ne 15) { throw "Invalid column count in Catalog.csv line $($i + 1)" }
        $n = @()
        for ($j = 1; $j -le 9; $j++) { $n += (Parse-Double $c[$j]) }
        $invalid = $false
        foreach ($v in $n) {
            if ([double]::IsNaN($v) -or [double]::IsInfinity($v) -or $v -lt 0) { $invalid = $true; break }
        }
        $kind = $c[10]
        if (-not $invalid) {
            if ($n[0] -le 0 -or $n[1] -le 0 -or $n[2] -le 0 -or $n[3] -le 0 -or $n[4] -le 0 -or $n[5] -le 0 -or $n[7] -le 0) { $invalid = $true }
            if ($kind -ne 'Tension' -and $kind -ne 'Compression') { $invalid = $true }
            if ($c[0].Length -eq 0 -or $c[11].Length -eq 0 -or $c[14].Length -eq 0) { $invalid = $true }
            if ($c[12] -ne 'Standard' -and $c[12] -ne 'Economy') { $invalid = $true }
            if ($c[13] -ne 'A' -and $c[13] -ne 'B' -and $c[13] -ne '-') { $invalid = $true }
            if ($kind -eq 'Compression' -and ($n[6] -ne 0 -or $n[8] -ge $n[2] -or $n[4] -gt $n[2])) { $invalid = $true }
        }
        if ($invalid) { throw "Invalid row in Catalog.csv line $($i + 1): $($c[0])" }
        $inner = $c[0].StartsWith('V', [System.StringComparison]::Ordinal) -or $c[0].StartsWith('E-GV', [System.StringComparison]::Ordinal)
        if ($inner -and $n[1] -lt ($n[0] + 2 * $n[3] - 0.051)) {
            throw "Invalid inner-reference OD in Catalog.csv line $($i + 1): $($c[0])"
        }
        $model = "$($c[0])$(Format-Num $n[0])-$(Format-Num $n[2])"
        if (-not $seen.Add($model)) {
            throw "Duplicate model in Catalog.csv: $model"
        }
        $items.Add([pscustomobject]@{
            Model           = $model
            Type            = $c[0]
            Kind            = $kind
            HookForm        = $c[13]
            Material        = $c[11]
            Range           = $c[12]
            D               = $n[1]
            NominalDiameter = $n[0]
            InnerReference  = $inner
            L               = $n[2]
            Wire            = $n[3]
            Fmax            = $n[4]
            Pmax            = $n[5]
            Pi              = $n[6]
            K               = $n[7]
            SolidLength     = $n[8]
        })
    }
    return $items
}

Write-Host "Loading spring datasets from $dataDir ..."
$warnings = New-Object System.Collections.Generic.List[string]
$all = New-Object System.Collections.Generic.List[object]
foreach ($s in (Load-LegacyCsv (Join-Path $dataDir 'Misumi_SpringTension.csv') 'Tension' $warnings)) { $all.Add($s) }
foreach ($s in (Load-LegacyCsv (Join-Path $dataDir 'Misumi_SpringTensionB.csv') 'Tension' $warnings)) { $all.Add($s) }
foreach ($s in (Load-LegacyCsv (Join-Path $dataDir 'Misumi_SpringCompression.csv') 'Compression' $warnings)) { $all.Add($s) }
foreach ($s in (Load-CatalogCsv (Join-Path $dataDir 'Catalog.csv'))) { $all.Add($s) }
$expanded = @(Get-Content -LiteralPath (Join-Path $dataDir 'ExpandedCatalog.json') -Raw -Encoding UTF8 | ConvertFrom-Json)
foreach ($s in $expanded) {
    foreach ($name in @('D','NominalDiameter','L','Wire','Fmax','Pmax','Pi','K','SolidLength')) {
        $v = [double]$s.$name
        if ([double]::IsNaN($v) -or [double]::IsInfinity($v) -or $v -lt 0) { throw "Invalid $name in $($s.Model)" }
    }
    if ($s.D -le 0 -or $s.L -le 0 -or $s.K -le 0 -or $s.Fmax -le 0 -or $s.Pmax -le 0) { throw "Invalid spring: $($s.Model)" }
    if ($s.Wire -eq 0 -and $s.WireShape -ne 'Shaped') { throw "Missing wire dimensions: $($s.Model)" }
    if ($s.Kind -eq 'Compression' -and ($s.Pi -ne 0 -or $s.SolidLength -ge $s.L -or $s.Fmax -gt $s.L)) { throw "Invalid compression limits: $($s.Model)" }
    $all.Add($s)
}

$uniqueModels = New-Object System.Collections.Generic.HashSet[string]
foreach ($s in $all) {
    if (-not $uniqueModels.Add($s.Model)) {
        throw "Duplicate spring model detected: $($s.Model)"
    }
}

if ($all.Count -ne (2815 + $expanded.Count)) {
    throw "Unexpected spring model count: $($all.Count)"
}

$tensionCount = ($all | Where-Object { $_.Kind -eq 'Tension' }).Count
$compCount = ($all | Where-Object { $_.Kind -eq 'Compression' }).Count
Write-Host "Verified $($all.Count) unique models (Tension: $tensionCount, Compression: $compCount, Warnings: $($warnings.Count))."

# Build compact dictionary-encoded payload
$typeMap = @{}
$types = New-Object System.Collections.Generic.List[string]
$matMap = @{}
$materials = New-Object System.Collections.Generic.List[string]
$sbRows = New-Object System.Text.StringBuilder
[void]$sbRows.Append('[')
for ($i = 0; $i -lt $all.Count; $i++) {
    $s = $all[$i]
    if (-not $typeMap.ContainsKey($s.Type)) {
        $typeMap[$s.Type] = $types.Count
        $types.Add($s.Type)
    }
    if (-not $matMap.ContainsKey($s.Material)) {
        $matMap[$s.Material] = $materials.Count
        $materials.Add($s.Material)
    }
    $kindIdx = if ($s.Kind -eq 'Compression') { 1 } else { 0 }
    $hookIdx = if ($s.HookForm -eq 'A') { 1 } elseif ($s.HookForm -eq 'B') { 2 } elseif ($s.HookForm -eq '自在') { 3 } elseif ($s.HookForm -eq 'ダブル') { 4 } else { 0 }
    $rangeIdx = if ($s.Range -eq 'Economy') { 1 } else { 0 }
    $innerBit = if ($s.InnerReference) { 1 } else { 0 }
    $escapedModel = $s.Model.Replace('\', '\\').Replace('"', '\"')
    $extra = [ordered]@{}
    foreach ($name in @('InnerDiameter','WireShape','NominalLabel','LimitKnown','Note','Source','Adjustable','Parameter')) {
        if ($s.PSObject.Properties[$name] -and $null -ne $s.$name) { $extra[$name] = $s.$name }
    }
    $extraJson = ConvertTo-Json -InputObject $extra -Compress
    if ($i -gt 0) { [void]$sbRows.Append(',') }
    [void]$sbRows.Append("[`"$escapedModel`",$($typeMap[$s.Type]),$kindIdx,$hookIdx,$($matMap[$s.Material]),$rangeIdx,$(Format-Num $s.D),$(Format-Num $s.NominalDiameter),$innerBit,$(Format-Num $s.L),$(Format-Num $s.Wire),$(Format-Num $s.Fmax),$(Format-Num $s.Pmax),$(Format-Num $s.Pi),$(Format-Num $s.K),$(Format-Num $s.SolidLength),$extraJson]")
}
[void]$sbRows.Append(']')

$typesJson = ($types | ForEach-Object { "`"$($_.Replace('\','\\').Replace('"','\"'))`"" }) -join ','
$matsJson = ($materials | ForEach-Object { "`"$($_.Replace('\','\\').Replace('"','\"'))`"" }) -join ','
$packedJson = "{`"warningsCount`":$($warnings.Count),`"types`":[$typesJson],`"materials`":[$matsJson],`"rows`":$($sbRows.ToString())}"

$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$pluginVersion = $manifest.version

$engineJs = [System.IO.File]::ReadAllText((Join-Path $srcDir 'engine.js'), [System.Text.Encoding]::UTF8)
$codeblockJs = [System.IO.File]::ReadAllText((Join-Path $srcDir 'codeblock.js'), [System.Text.Encoding]::UTF8)
$viewJs = [System.IO.File]::ReadAllText((Join-Path $srcDir 'view.js'), [System.Text.Encoding]::UTF8)
$pluginJs = [System.IO.File]::ReadAllText((Join-Path $srcDir 'plugin.js'), [System.Text.Encoding]::UTF8)

$banner = @"
/*
 * SpringFinder (ばね選定) for Obsidian v$pluginVersion
 * Generated by scripts/build.ps1 - Do not edit directly; edit files under src/ instead.
 */
'use strict';

const obsidian = require('obsidian');

const PLUGIN_VERSION = '$pluginVersion';
const PACKED_SPRING_DATA = $packedJson;

"@

$bundle = $banner + "`n" + $engineJs + "`n" + $codeblockJs + "`n" + $viewJs + "`n" + $pluginJs + "`nmodule.exports = SpringFinderPlugin;`n"

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$mainOut = Join-Path $repoRoot 'main.js'
[System.IO.File]::WriteAllText($mainOut, $bundle, $utf8NoBom)

$stylesSrc = Join-Path $srcDir 'styles.css'
$stylesOut = Join-Path $repoRoot 'styles.css'
$stylesText = [System.IO.File]::ReadAllText($stylesSrc, [System.Text.Encoding]::UTF8)
[System.IO.File]::WriteAllText($stylesOut, $stylesText, $utf8NoBom)

$mainSizeKb = [Math]::Round((Get-Item $mainOut).Length / 1024.0, 1)
$cssSizeKb = [Math]::Round((Get-Item $stylesOut).Length / 1024.0, 1)
Write-Host "Built main.js ($mainSizeKb KB) and styles.css ($cssSizeKb KB) for v$pluginVersion."

if ($Verify) {
    if ($manifest.id -ne 'spring-finder') { throw "Unexpected manifest id: $($manifest.id)" }
    if ((Get-Item $mainOut).Length -lt 100000) { throw "main.js looks too small." }
    if ((Get-Item $stylesOut).Length -lt 1000) { throw "styles.css looks too small." }
    Write-Host "Verification PASSED."
}
