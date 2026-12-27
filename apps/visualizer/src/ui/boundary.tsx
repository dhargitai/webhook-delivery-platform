import { Component, type ReactNode } from 'react';

/**
 * Catches what is thrown while anything inside it renders, which would else take
 * the whole page with it. Only a class can do this in React.
 */
export class Boundary extends Component<
  { onError: () => void; children: ReactNode },
  { hasFailed: boolean }
> {
  override state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  override componentDidCatch(): void {
    this.props.onError();
  }

  override render(): ReactNode {
    return this.state.hasFailed ? null : this.props.children;
  }
}
