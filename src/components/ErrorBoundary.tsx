import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  viewName: string;
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMsg: string;
  errorStack: string;
  copied: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    errorMsg: '',
    errorStack: '',
    copied: false,
  };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    const msg = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const stack = error instanceof Error && error.stack ? error.stack : '';
    return { hasError: true, errorMsg: msg, errorStack: stack, copied: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const combined = [error.stack || String(error), info.componentStack || ''].filter(Boolean).join('\n\n');
    this.setState({ errorStack: combined });
    console.error(`[MZB ErrorBoundary:${this.props.viewName}]`, error, info);
  }

  private handleCopy = async () => {
    const report = [
      `[孟子的战斗轮 · 运行时异常捕获]`,
      `视图: ${this.props.viewName}`,
      `时间: ${new Date().toISOString()}`,
      `错误: ${this.state.errorMsg}`,
      `堆栈:\n${this.state.errorStack || '(无堆栈)'}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(report);
      this.setState({ copied: true });
    } catch {
      window.prompt('复制以下报错信息发给 KP：', report);
    }
  };

  private handleRecover = () => {
    this.setState({ hasError: false, errorMsg: '', errorStack: '', copied: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <div
        style={{
          height: '100%',
          minHeight: 160,
          background: '#0000aa',
          color: '#ffffff',
          fontFamily: 'Consolas, "Zpix", monospace',
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          fontSize: 12,
          boxSizing: 'border-box',
          overflow: 'auto',
        }}
      >
        <div style={{ background: '#c0c0c0', color: '#0000aa', fontWeight: 700, padding: '2px 6px', alignSelf: 'flex-start' }}>
          孟子的战斗轮.exe · 发生了意外异常 ({this.props.viewName})
        </div>
        <div>页面已拦截崩溃以防止白屏，请点击下方按钮复制报错堆栈发给 KP：</div>
        <pre
          style={{
            margin: 0,
            padding: 6,
            background: '#000066',
            border: '1px solid #88aaff',
            color: '#ffff99',
            fontSize: 11,
            maxHeight: 140,
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-all',
          }}
        >
          {this.state.errorMsg}
          {this.state.errorStack ? `\n${this.state.errorStack}` : ''}
        </pre>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn-xs accent" onClick={() => void this.handleCopy()}>
            {this.state.copied ? '✓ 已复制报错信息' : '📋 一键复制报错'}
          </button>
          <button type="button" className="btn-xs" onClick={this.handleRecover}>
            尝试恢复界面
          </button>
          <button type="button" className="btn-xs" onClick={() => window.location.reload()}>
            刷新当前视图
          </button>
        </div>
      </div>
    );
  }
}
