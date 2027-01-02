export function symbols(mask: string | undefined | null) {
  if (!mask) return
  const [width, height, borderRadius] =
    mask === 'circle'
      ? [14, 14, 7]
      : mask === 'bar'
        ? [22, 12, 2]
        : mask === 'pause'
          ? [5, 14, 1]
          : mask === 'dot'
            ? [10, 10, 5]
            : mask === 'dash'
              ? [20, 8, 4]
              : [12, 12, 0]
  const shape = (
    <div
      style={{
        width,
        height,
        borderRadius,
        background: '#fff',
        margin: mask === 'pause' ? undefined : 'auto',
      }}
    />
  )
  return Array.from({ length: 3 }, (_, i) =>
    mask === 'pause' ? (
      <div key={i} style={{ display: 'flex', justifyContent: 'center', gap: 4 }}>
        {shape}
        {shape}
      </div>
    ) : (
      shape
    ),
  )
}
