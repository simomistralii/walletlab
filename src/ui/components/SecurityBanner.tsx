export function SecurityBanner({ compact = false }: { compact?: boolean }) {
  return (
    <div className="security-banner" role="note" aria-label="security warning">
      <strong>Unaudited, testnet-first software.</strong>{' '}
      <span>
        A browser wallet is not a hardware wallet: anything running on this machine, and any extension with access to this page,
        can read the seed while the wallet is unlocked. Do not put real funds in it.
      </span>
      {compact ? null : (
        <span className="security-banner-extra">
          Keys are generated here, encrypted here (PBKDF2 600k + AES-256-GCM) and never sent anywhere. Every transaction is signed
          on this device and broadcast only to the nodes you configure.
        </span>
      )}
    </div>
  );
}
