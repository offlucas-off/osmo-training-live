import { useState } from 'react';
import { KeyRound, X } from 'lucide-react';

interface Props {
  onSubmit: (pin: string) => Promise<void>;
  onClose: () => void;
}

export default function ModeratorModal({ onSubmit, onClose }: Props) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(pin);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit} role="dialog" aria-modal="true">
        <button type="button" className="modal-close" onClick={onClose} aria-label="Fechar">
          <X size={18} />
        </button>
        <h2>
          <KeyRound size={18} /> Acesso do Moderador
        </h2>
        <p className="muted small">Informe o PIN para destacar mensagens, marcar dúvidas e controlar a transmissão.</p>
        <input
          className="input"
          type="password"
          inputMode="numeric"
          autoFocus
          placeholder="PIN"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          autoComplete="off"
        />
        {error && <p className="err">{error}</p>}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn primary" disabled={busy || !pin}>
            {busy ? 'Verificando…' : 'Entrar'}
          </button>
        </div>
      </form>
    </div>
  );
}
