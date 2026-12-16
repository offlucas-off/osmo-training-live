<#
.SYNOPSIS
    Habilita o RTMP-In nativo no Microsoft Teams e valida conectividade de rede.

.DESCRIPTION
    Configura a política de reunião do Microsoft Teams (Set-CsTeamsMeetingPolicy)
    para permitir entrada de mídia via RTMP (-AllowedStreamingMediaInput "RTMP").

    IMPORTANTE (Migração Abril/2026):
    A Microsoft passou a exigir licença Teams Enterprise para o recurso nativo
    de RTMP-In em reuniões (substituindo o modelo anterior de Teams Premium para
    este recurso). Garanta que os organizadores da reunião possuam a licença
    adequada antes de habilitar a política.

.PARAMETER Identity
    Identidade da política de reunião no Teams (padrão: "Global").
    Exemplo: "Global" ou "Tag:TreinamentoAoVivo".

.PARAMETER RtmpIngestHost
    Host de referência do endpoint RTMP-In do Microsoft Teams para teste TCP.
    Padrão: "rtmpingest.mcr.teams.cloud.microsoft" (subdomínio de *.rtmpingest.mcr.teams.cloud.microsoft).

.PARAMETER SkipNetworkCheck
    Quando informado, ignora os testes de porta via Test-NetConnection.

.PARAMETER Connect
    Quando informado, executa Connect-MicrosoftTeams antes de aplicar a política.

.EXAMPLE
    .\Configure-TeamsRtmpIn.ps1 -WhatIf
    Simula a execução sem alterar a política no tenant (dry-run).

.EXAMPLE
    .\Configure-TeamsRtmpIn.ps1 -Identity "Global" -Connect
    Conecta no módulo MicrosoftTeams e habilita RTMP-In na política Global.
#>
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'Medium')]
param(
    [Parameter(Mandatory = $false)]
    [string]$Identity = 'Global',

    [Parameter(Mandatory = $false)]
    [string]$RtmpIngestHost = 'rtmpingest.mcr.teams.cloud.microsoft',

    [Parameter(Mandatory = $false)]
    [switch]$SkipNetworkCheck,

    [Parameter(Mandatory = $false)]
    [switch]$Connect
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Write-Host '=== Osmo Training Live :: Configuração RTMP-In do Microsoft Teams ===' -ForegroundColor Cyan

# 1. Verifica disponibilidade do módulo MicrosoftTeams
$teamsModule = Get-Module -ListAvailable -Name 'MicrosoftTeams' | Select-Object -First 1
if (-not $teamsModule) {
    Write-Warning 'Módulo PowerShell "MicrosoftTeams" não encontrado.'
    Write-Host 'Instale com: Install-Module -Name MicrosoftTeams -Scope CurrentUser' -ForegroundColor Yellow
    if (-not $WhatIfPreference) {
        throw 'Módulo MicrosoftTeams ausente. Instale-o antes de aplicar a política.'
    }
} else {
    Write-Host "[OK] Módulo MicrosoftTeams encontrado (v$($teamsModule.Version))." -ForegroundColor Green
    Import-Module MicrosoftTeams -ErrorAction Stop
}

# 2. Conexão opcional ao tenant Microsoft Teams
if ($Connect) {
    if ($PSCmdlet.ShouldProcess('Microsoft Teams Tenant', 'Connect-MicrosoftTeams')) {
        Write-Host 'Conectando ao Microsoft Teams...' -ForegroundColor Cyan
        Connect-MicrosoftTeams | Out-Null
    }
}

# 3. Aplica Set-CsTeamsMeetingPolicy com suporte a -WhatIf (dry-run)
$targetDesc = "CsTeamsMeetingPolicy '$Identity' (AllowedStreamingMediaInput = RTMP)"
if ($PSCmdlet.ShouldProcess($targetDesc, 'Set-CsTeamsMeetingPolicy')) {
    Write-Host "Aplicando AllowedStreamingMediaInput='RTMP' em '$Identity'..." -ForegroundColor Cyan
    Set-CsTeamsMeetingPolicy -Identity $Identity -AllowedStreamingMediaInput 'RTMP'

    Write-Host 'Conferindo política aplicada:' -ForegroundColor Cyan
    Get-CsTeamsMeetingPolicy -Identity $Identity |
        Select-Object Identity, AllowedStreamingMediaInput |
        Format-Table -AutoSize
}

# 4. Teste de conectividade de firewall/rede para portas RTMP-In do Teams
# Documentação Microsoft: portas 50118/50119 (RTMPS/RTMP seguro) e 1935/1936 (RTMP/RTMPS)
# para *.rtmpingest.mcr.teams.cloud.microsoft
if (-not $SkipNetworkCheck) {
    Write-Host ''
    Write-Host "Testando conectividade TCP para '$RtmpIngestHost' (domínio *.rtmpingest.mcr.teams.cloud.microsoft)..." -ForegroundColor Cyan

    $ports = @(50118, 50119, 1935, 1936)
    $results = @()

    foreach ($port in $ports) {
        try {
            $tnc = Test-NetConnection -ComputerName $RtmpIngestHost -Port $port -WarningAction SilentlyContinue
            $results += [PSCustomObject]@{
                Host         = $RtmpIngestHost
                Port         = $port
                TcpSucceeded = [bool]$tnc.TcpTestSucceeded
                RemoteAddr   = $tnc.RemoteAddress
            }
        } catch {
            $results += [PSCustomObject]@{
                Host         = $RtmpIngestHost
                Port         = $port
                TcpSucceeded = $false
                RemoteAddr   = "Erro: $($_.Exception.Message)"
            }
        }
    }

    $results | Format-Table -AutoSize

    $failed = @($results | Where-Object { -not $_.TcpSucceeded })
    if ($failed.Count -gt 0) {
        Write-Warning ("Algumas portas não responderam diretamente no host genérico '$RtmpIngestHost'. " +
            'Observação: em produção, o Teams gera um subdomínio específico por reunião (ex.: <id>.rtmpingest.mcr.teams.cloud.microsoft). ' +
            'Garanta no firewall corporativo a liberação de saída TCP para *.rtmpingest.mcr.teams.cloud.microsoft nas portas 50118, 50119, 1935 e 1936.')
    } else {
        Write-Host '[OK] Todas as portas RTMP-In testadas responderam com sucesso.' -ForegroundColor Green
    }
}

Write-Host 'Concluído.' -ForegroundColor Green
