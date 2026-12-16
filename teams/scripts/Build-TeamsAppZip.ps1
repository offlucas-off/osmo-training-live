<#
.SYNOPSIS
    Valida o manifest.json do Microsoft Teams e gera o pacote .zip para upload.

.DESCRIPTION
    Lê teams/app-manifest/manifest.json, substitui o placeholder {{PUBLIC_HTTPS_HOST}}
    pelo domínio HTTPS informado em -Domain, valida a estrutura JSON e campos
    obrigatórios (versão 1.17, configurableTabs, validDomains, ícones) e gera o
    arquivo teams/dist/osmo-training-teams-app.zip em UTF-8 sem BOM.

.PARAMETER Domain
    Domínio público ou intranet HTTPS (sem https://), por exemplo:
    "treino.suaempresa.com.br" ou "osmo-treino.trycloudflare.com".

.PARAMETER ManifestPath
    Caminho para o manifest.json base. Padrão: ..\app-manifest\manifest.json.

.PARAMETER OutputZip
    Caminho do arquivo .zip de saída. Padrão: ..\dist\osmo-training-teams-app.zip.

.EXAMPLE
    .\Build-TeamsAppZip.ps1 -Domain "treino.minhaempresa.com.br"
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Domain,

    [Parameter(Mandatory = $false)]
    [string]$ManifestPath = (Join-Path (Split-Path -Parent $PSScriptRoot) 'app-manifest\manifest.json'),

    [Parameter(Mandatory = $false)]
    [string]$OutputZip = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist\osmo-training-teams-app.zip')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Normaliza domínio removendo protocolo e barras finais
$cleanDomain = $Domain.Trim() -replace '^https?://', ''
$cleanDomain = $cleanDomain.TrimEnd('/')

if ([string]::IsNullOrWhiteSpace($cleanDomain) -or $cleanDomain -match '\{\{|\}\}|\s') {
    throw "Domínio inválido: '$Domain'. Informe apenas o hostname HTTPS (ex.: treino.empresa.com.br)."
}

if (-not (Test-Path -LiteralPath $ManifestPath)) {
    throw "Manifesto não encontrado em: $ManifestPath"
}

$manifestDir = Split-Path -Parent $ManifestPath
$colorIconPath = Join-Path $manifestDir 'color.png'
$outlineIconPath = Join-Path $manifestDir 'outline.png'

if (-not (Test-Path -LiteralPath $colorIconPath)) {
    throw "Ícone color.png não encontrado em: $colorIconPath"
}
if (-not (Test-Path -LiteralPath $outlineIconPath)) {
    throw "Ícone outline.png não encontrado em: $outlineIconPath"
}

Write-Host "Lendo manifesto base: $ManifestPath" -ForegroundColor Cyan
$rawManifest = [System.IO.File]::ReadAllText($ManifestPath, [System.Text.Encoding]::UTF8)
$resolvedManifest = $rawManifest.Replace('{{PUBLIC_HTTPS_HOST}}', $cleanDomain)

if ($resolvedManifest -match '\{\{[^\}]+\}\}') {
    throw 'Ainda existem placeholders {{...}} não substituídos no manifest.json.'
}

# Valida JSON e campos essenciais do Teams Manifest v1.17
try {
    $parsed = $resolvedManifest | ConvertFrom-Json
} catch {
    throw "Falha ao interpretar manifest.json como JSON válido: $($_.Exception.Message)"
}

if ($parsed.manifestVersion -ne '1.17') {
    throw "manifestVersion esperado '1.17', encontrado '$($parsed.manifestVersion)'."
}

if (-not $parsed.configurableTabs -or $parsed.configurableTabs.Count -lt 1) {
    throw 'manifest.json deve declarar ao menos um item em configurableTabs.'
}

if (-not $parsed.validDomains -or ($parsed.validDomains -notcontains $cleanDomain)) {
    throw "validDomains deve conter '$cleanDomain'."
}

# Cria diretório temporário para empacotamento limpo (manifest.json + color.png + outline.png na raiz do .zip)
$stagingDir = Join-Path ([System.IO.Path]::GetTempPath()) ("teams-app-build-" + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null

try {
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $stagedManifestPath = Join-Path $stagingDir 'manifest.json'
    [System.IO.File]::WriteAllText($stagedManifestPath, $resolvedManifest, $utf8NoBom)

    Copy-Item -LiteralPath $colorIconPath -Destination (Join-Path $stagingDir 'color.png') -Force
    Copy-Item -LiteralPath $outlineIconPath -Destination (Join-Path $stagingDir 'outline.png') -Force

    $outDir = Split-Path -Parent $OutputZip
    if (-not (Test-Path -LiteralPath $outDir)) {
        New-Item -ItemType Directory -Path $outDir -Force | Out-Null
    }

    if (Test-Path -LiteralPath $OutputZip) {
        Remove-Item -LiteralPath $OutputZip -Force
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory($stagingDir, $OutputZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

    Write-Host "[OK] Pacote gerado com sucesso: $OutputZip" -ForegroundColor Green
    Write-Host "     Domínio configurado: https://$cleanDomain" -ForegroundColor Gray
    Write-Host '     Próximo passo: Teams Admin Center -> Gerenciar aplicativos -> Carregar novo aplicativo.' -ForegroundColor Gray
} finally {
    if (Test-Path -LiteralPath $stagingDir) {
        Remove-Item -LiteralPath $stagingDir -Recurse -Force
    }
}
