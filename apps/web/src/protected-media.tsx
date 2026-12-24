import { useEffect, useState } from 'react';
import { fetchProtectedMedia } from './api.js';

export type ProtectedMedia = {
  id: string;
  kind: 'IMAGE' | 'AUDIO' | 'DOCUMENT';
  filename: string | null;
  storageStatus: string;
};

/** Arquivo do cliente, baixado com a sessão do painel e nunca por link público. */
export function ProtectedMediaPreview({
  conversationId,
  media,
}: {
  conversationId: string;
  media: ProtectedMedia;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (media.storageStatus !== 'STORED') return;
    const controller = new AbortController();
    let active = true;
    let currentUrl: string | null = null;

    void fetchProtectedMedia(
      `/api/conversations/${conversationId}/media/${media.id}`,
      controller.signal,
    )
      .then((blob) => {
        if (!active) return;
        currentUrl = URL.createObjectURL(blob);
        setObjectUrl(currentUrl);
        setFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted && active) setFailed(true);
      });

    return () => {
      active = false;
      controller.abort();
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [conversationId, media.id, media.storageStatus]);

  // A falha de download tem texto próprio: "Arquivo não disponível" não pode
  // durar para sempre sem dizer que o arquivo chegou e não pôde ser baixado.
  if (media.storageStatus === 'FAILED')
    return (
      <span className="conv-media-failed">
        Não foi possível baixar este arquivo. Ele chegou pelo WhatsApp, mas não foi baixado.
      </span>
    );
  if (media.storageStatus !== 'STORED') return <span>Arquivo não disponível</span>;
  if (failed) return <span>Não foi possível carregar o arquivo</span>;
  if (!objectUrl) return <span>Carregando arquivo…</span>;

  if (media.kind === 'IMAGE') {
    return (
      <img loading="lazy" src={objectUrl} alt={media.filename ?? 'Foto enviada pelo cliente'} />
    );
  }
  if (media.kind === 'AUDIO') {
    return <audio controls preload="metadata" src={objectUrl} />;
  }
  return (
    <a href={objectUrl} target="_blank" rel="noreferrer">
      Abrir {media.filename ?? 'documento'}
    </a>
  );
}
