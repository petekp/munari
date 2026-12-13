// Marble overlay boundary — an error boundary around the decorative renderer.
// A failed decorative renderer must not unmount a working HTML catalogue.

import { Component, type ReactNode } from 'react'

export class MarbleOverlayBoundary extends Component<{
  children: ReactNode
  onFailure: () => void
}, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onFailure() }
  render() { return this.state.failed ? null : this.props.children }
}
