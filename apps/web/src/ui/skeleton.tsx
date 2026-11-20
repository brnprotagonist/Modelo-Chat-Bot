type SkeletonProps = {
  /** Largura real do conteúdo que vai chegar (ex.: "180px", "100%"). */
  width?: string;
  /** Altura real do conteúdo que vai chegar (ex.: "26px", "64px"). */
  height?: string;
  /** Raio do bloco; use o mesmo raio do componente real. */
  radius?: string;
  /** Nome acessível enquanto carrega. */
  label?: string;
};

/**
 * Bloco de carregamento com as dimensões reais do conteúdo. O tamanho é
 * sempre informado: esqueleto de tamanho errado causa salto de layout.
 */
export function Skeleton({
  width = '100%',
  height = '16px',
  radius,
  label = 'Carregando',
}: SkeletonProps) {
  return (
    <span
      className="ui-skeleton"
      role="status"
      aria-label={label}
      data-testid="ui-skeleton"
      style={{ width, height, borderRadius: radius }}
    />
  );
}

type SkeletonTextProps = {
  /** Quantas linhas de texto vão chegar. */
  lines?: number;
  lineHeight?: string;
  label?: string;
};

/** Esqueleto de um parágrafo: últimas linhas mais curtas, como o texto real. */
export function SkeletonText({
  lines = 3,
  lineHeight = '12px',
  label = 'Carregando',
}: SkeletonTextProps) {
  return (
    <span className="ui-skeleton-stack" role="status" aria-label={label}>
      {Array.from({ length: Math.max(1, lines) }, (_, index) => (
        <span
          key={index}
          className="ui-skeleton"
          data-testid="ui-skeleton"
          style={{ height: lineHeight, width: index === lines - 1 ? '60%' : '100%' }}
        />
      ))}
    </span>
  );
}
