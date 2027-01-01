// Paint starter document — creates a crisp MS Paint color-study canvas and
// four sculpted Munari material shapes on first load so glass refraction,
// specular lacquer highlights, brushed metal, iridescent foil, and directional
// GPU shadows are all immediately visible and interactive.
//
// Ownership: pure scene-initialization data used by `Paint.tsx` on mount and
// "Load Demo Scene".

import type { PaintShape } from './paintTypes'

export function paintStarterBackdrop(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.save()
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)

  // Subtle classic drafting grid in the corner so glass bending reads sharply.
  ctx.strokeStyle = '#e5e9f0'
  ctx.lineWidth = 1
  for (let x = 24; x < width; x += 24) {
    ctx.beginPath()
    ctx.moveTo(x + 0.5, 0)
    ctx.lineTo(x + 0.5, height)
    ctx.stroke()
  }
  for (let y = 24; y < height; y += 24) {
    ctx.beginPath()
    ctx.moveTo(0, y + 0.5)
    ctx.lineTo(width, y + 0.5)
    ctx.stroke()
  }

  // Diagonal retro color-study stripes under the crystal glass dome.
  ctx.save()
  ctx.beginPath()
  ctx.rect(40, 56, width - 80, height - 112)
  ctx.clip()

  const stripeColors = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#6a4c93', '#ff8040']
  const stripeW = 34
  for (let i = -10; i < 16; i += 1) {
    ctx.fillStyle = stripeColors[((i % stripeColors.length) + stripeColors.length) % stripeColors.length]!
    ctx.beginPath()
    const x = i * stripeW + 10
    ctx.moveTo(x, 40)
    ctx.lineTo(x + 18, 40)
    ctx.lineTo(x - 160 + 18, height - 40)
    ctx.lineTo(x - 160, height - 40)
    ctx.closePath()
    ctx.fill()
  }

  // Clean white study mat over the right half so shadows pop with crisp contrast.
  ctx.fillStyle = '#f8f9fb'
  ctx.fillRect(width * 0.43, 56, width * 0.57 - 40, height - 112)
  ctx.strokeStyle = '#000080'
  ctx.lineWidth = 2
  ctx.strokeRect(width * 0.43, 56, width * 0.57 - 40, height - 112)

  // Checkerboard target swatch inside the left stripe band for chromatic prism fringes.
  const checkerX = 112
  const checkerY = 178
  const cell = 14
  for (let cy = 0; cy < 6; cy += 1) {
    for (let cx = 0; cx < 6; cx += 1) {
      ctx.fillStyle = (cx + cy) % 2 === 0 ? '#111827' : '#ffffff'
      ctx.fillRect(checkerX + cx * cell, checkerY + cy * cell, cell, cell)
    }
  }

  // Hand-drawn MS Paint pixel flourish & signature caption.
  ctx.fillStyle = '#111827'
  ctx.font = 'bold 28px "Arial", sans-serif'
  ctx.fillText('MUNARI PAINT', width * 0.43 + 26, 108)
  ctx.fillStyle = '#4b5563'
  ctx.font = '13px "Arial", sans-serif'
  ctx.fillText('Pixels below · Real PBR materials & shadows above', width * 0.43 + 28, 130)

  // Playful pixel squiggle under the title.
  ctx.strokeStyle = '#ff0080'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(width * 0.43 + 28, 146)
  for (let i = 0; i <= 18; i += 1) {
    ctx.lineTo(width * 0.43 + 28 + i * 10, 146 + (i % 2 === 0 ? 0 : 6))
  }
  ctx.stroke()

  ctx.restore()

  // Crisp classic outer frame.
  ctx.strokeStyle = '#000000'
  ctx.lineWidth = 2
  ctx.strokeRect(40, 56, width - 80, height - 112)

  // Footer caption.
  ctx.fillStyle = '#334155'
  ctx.font = 'bold 11px "Courier New", monospace'
  ctx.fillText('Tip: Draw directly on 3D shapes with Pencil or Airbrush — ink reacts to each material!', 42, height - 30)
  ctx.restore()
}

export function createStarterShapes(): readonly PaintShape[] {
  return [
    {
      id: 'starter-lacquer',
      kind: 'rounded-rect',
      x: 344,
      y: 176,
      width: 174,
      height: 118,
      rotation: -0.04,
      color: '#b81d24',
      rimColor: '#40060c',
      strokeWidth: 2,
      fillMode: 'solid',
      material: 'lacquer-gloss',
      profile: 'pillow',
      elevation: 22,
      thickness: 22,
      shadowOpacity: 0.32,
      shadowBlur: 14,
      edgeLight: true,
      hoverTilt: true,
    },
    {
      id: 'starter-titanium-star',
      kind: 'star',
      x: 526,
      y: 162,
      width: 132,
      height: 132,
      rotation: 0.14,
      color: '#c2beb8',
      rimColor: '#3f3d3a',
      strokeWidth: 2,
      fillMode: 'solid',
      material: 'titanium-brushed',
      profile: 'slab',
      elevation: 28,
      thickness: 18,
      shadowOpacity: 0.34,
      shadowBlur: 16,
      edgeLight: false,
      hoverTilt: true,
    },
    {
      id: 'starter-foil-diamond',
      kind: 'diamond',
      x: 424,
      y: 294,
      width: 148,
      height: 102,
      rotation: 0,
      color: '#5a6070',
      rimColor: '#1f232b',
      strokeWidth: 2,
      fillMode: 'solid',
      material: 'foil-oil-slick',
      profile: 'slab',
      elevation: 18,
      thickness: 16,
      shadowOpacity: 0.28,
      shadowBlur: 13,
      edgeLight: true,
      hoverTilt: true,
    },
    {
      id: 'starter-crystal-lens',
      kind: 'ellipse',
      x: 116,
      y: 142,
      width: 158,
      height: 158,
      rotation: 0,
      color: '#f2f7ff',
      rimColor: '#7c93b5',
      strokeWidth: 2,
      fillMode: 'solid',
      material: 'glass-crystal',
      profile: 'pillow',
      elevation: 30,
      thickness: 26,
      shadowOpacity: 0.22,
      shadowBlur: 18,
      edgeLight: true,
      hoverTilt: true,
    },
  ]
}
