# Makes the signing key of the Android app on a Windows PC and walks through storing it on GitHub.
# Needs nothing installed. Run it in PowerShell:
#   irm https://raw.githubusercontent.com/fabricefrei/sport-app/main/scripts/make-android-key.ps1 | iex
# The key file stays on this PC, the password is only shown and copied; nothing is sent anywhere by the script.

& {
    $ErrorActionPreference = 'Stop'
    $page = 'https://github.com/fabricefrei/sport-app/settings/secrets/actions'
    $folder = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'sport-app-key'
    $file = Join-Path $folder 'sportapp.p12'

    if (Test-Path $file) {
        Write-Host "There is already a key: $file" -ForegroundColor Yellow
        Write-Host 'It stays as it is: a new key could not update an app signed with the old one.'
        Set-Clipboard ([Convert]::ToBase64String([IO.File]::ReadAllBytes($file)))
        Write-Host 'The value for the secret ANDROID_KEYSTORE_BASE64 is copied, in case you need it again:'
        Write-Host $page
        return
    }

    # 40 random letters and digits
    $letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $byte = New-Object byte[] 1
    $password = ''
    while ($password.Length -lt 40) {
        $random.GetBytes($byte)
        if ($byte[0] -lt $letters.Length * 4) { $password += $letters[$byte[0] % $letters.Length] }
    }

    Write-Host 'Making the key ...'
    New-Item -ItemType Directory -Force $folder | Out-Null
    $cert = New-SelfSignedCertificate -Type Custom -Subject 'CN=Sport App' -KeyAlgorithm RSA -KeyLength 4096 `
        -HashAlgorithm SHA256 -KeyUsage DigitalSignature -KeyExportPolicy Exportable `
        -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddYears(40)
    try {
        $secure = ConvertTo-SecureString $password -AsPlainText -Force
        Export-PfxCertificate -Cert $cert -FilePath $file -Password $secure | Out-Null
    } finally {
        # Only the file is needed, not the copy in the Windows certificate store
        Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey
    }

    Write-Host ''
    Write-Host '1. Keep the key' -ForegroundColor Green
    Write-Host "   File:     $file"
    Write-Host "   Password: $password"
    Write-Host '   Put both into your password manager now (the file as an attachment, or on a second device).'
    Write-Host '   GitHub never shows them again, and without them the app has to be reinstalled once more.'
    Read-Host '   Press Enter when both are saved' | Out-Null

    Write-Host ''
    Write-Host '2. Store it on GitHub' -ForegroundColor Green
    Write-Host '   The page with the secrets opens. Do this twice: "New repository secret", type the name shown'
    Write-Host '   here into the small field "Name", paste the copied value into the large field "Secret", "Add secret".'
    Start-Process $page
    $secrets = @(
        @('ANDROID_KEYSTORE_BASE64', [Convert]::ToBase64String([IO.File]::ReadAllBytes($file)), 'the key file as text, very long'),
        @('ANDROID_KEYSTORE_PASSWORD', $password, 'the password from above')
    )
    foreach ($secret in $secrets) {
        Set-Clipboard $secret[1]
        Write-Host ''
        Write-Host "   Name:   $($secret[0])" -ForegroundColor Cyan
        Write-Host "   Secret: copied, paste it with Ctrl+V ($($secret[2]))"
        Read-Host '   Press Enter after "Add secret"' | Out-Null
    }
    Set-Clipboard ' '

    Write-Host ''
    Write-Host 'Done. The next build of the app is signed with this key.' -ForegroundColor Green
}
