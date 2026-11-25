import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
    };
  }

  override render() {
    if (this.state.hasError) {
      let friendly = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage);
        if (parsed?.error && parsed?.operationType) {
          friendly = `Database access error during ${parsed.operationType} (${parsed.path || 'unknown path'}): ${parsed.error}`;
        }
      } catch {
        // Plain error message
      }

      return (
        <div className="min-h-screen bg-[#F1E8D8] text-[#302F2C] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-8">
            <p className="text-xs font-medium text-[#B63838] mb-2">Application Recovery</p>
            <h1 className="text-2xl font-semibold text-[#302F2C] mb-3">
              Something interrupted your session
            </h1>
            <p className="text-sm text-[#85877F] leading-relaxed mb-6 break-words">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-sm font-medium hover:bg-[#522432] transition-colors"
            >
              Reload VayuSetu
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
