import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/** Глобальный перехватчик ошибок рендера React с возможностью перезагрузки. */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || "Неизвестная ошибка интерфейса",
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("ErrorBoundary caught an error:", error, info);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="app-shell">
          <main className="main-container">
            <section className="card" role="alert">
              <div className="card-head">
                <div>
                  <p className="eyebrow">Ошибка рендеринга</p>
                  <h2>Произошла ошибка интерфейса</h2>
                </div>
              </div>
              <p className="muted mb-md">{this.state.errorMessage}</p>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={this.handleReload}
                >
                  Перезагрузить
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() =>
                    this.setState({ hasError: false, errorMessage: "" })
                  }
                >
                  Попробовать продолжить
                </button>
              </div>
            </section>
          </main>
        </div>
      );
    }

    return this.props.children;
  }
}
