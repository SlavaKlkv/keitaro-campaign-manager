import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Предохранитель от необработанных ошибок рендера React в стиле дизайн-системы. */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Ошибка рендера приложения:", error, info);
  }

  private handleReset = (): void => {
    this.setState({ error: null });
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="app-shell">
        <main className="main-container">
          <section className="card" role="alert">
            <div className="card-head">
              <div>
                <p className="eyebrow">Сбой интерфейса</p>
                <h2>Произошла непредвиденная ошибка</h2>
              </div>
            </div>
            <div className="alert alert-danger mb-md">
              <span>{this.state.error.message || "Неизвестная ошибка рендера"}</span>
            </div>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={this.handleReload}
              >
                Перезагрузить страницу
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={this.handleReset}
              >
                Сбросить состояние
              </button>
            </div>
          </section>
        </main>
      </div>
    );
  }
}
