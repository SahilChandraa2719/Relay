import { Lock, MessageSquare, Sparkles, ShieldCheck, Moon, Sun, ArrowRight } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { useTheme } from '@/src/context/ThemeContext';
import { useToast } from '@/src/context/ToastContext';
import { AUTH_HERO_URL } from '@/src/types/relay';

export function SignInScreen() {
  const { signInWithGoogle, signingIn } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { pushToast } = useToast();

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Unable to complete sign-in. Please try again.',
        'error'
      );
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#F8F9FB] text-[#0F172A] dark:bg-[#0B0D11] dark:text-[#F1F5F9] flex flex-col">
      {/* Top Bar Contract: Brand — Quiet spacer — 1 Action */}
      <header className="w-full border-b border-slate-200 dark:border-[#1E232E] px-6 lg:px-12 py-4 flex items-center justify-between gap-8">
        <span className="font-display text-xl font-bold tracking-tight whitespace-nowrap shrink-0">
          Relay
        </span>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-[#242934] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161A22] transition-colors"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={handleSignIn}
            disabled={signingIn}
            className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {signingIn ? 'Connecting…' : 'Sign in'}
          </button>
        </div>
      </header>

      {/* Main Split Editorial Layout */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-center px-6 py-14 sm:px-12 lg:px-20">
          <div className="max-w-xl">
            <p className="text-xs font-medium tracking-wide text-slate-500 dark:text-slate-400">
              Private social network · End-to-end encrypted messaging
            </p>
            <h1 className="mt-4 font-display text-4xl sm:text-5xl font-bold leading-[1.1] tracking-tight text-slate-900 dark:text-white">
              Share freely. Speak privately with zero compromises.
            </h1>
            <p className="mt-5 text-base sm:text-lg leading-relaxed text-slate-600 dark:text-slate-400">
              Publish images, videos, and unfiltered commentary with real people. Exchange instant messages encrypted locally on your device using ECDH P-384 and AES-256-GCM.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={handleSignIn}
                disabled={signingIn}
                className="inline-flex items-center gap-2.5 rounded-lg bg-[#2563EB] px-6 py-3 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {signingIn ? 'Opening Google Sign-In…' : 'Continue with Google'}
                <ArrowRight className="h-4 w-4" />
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                No fake accounts · Keys stay on your device
              </span>
            </div>

            <div className="mt-12 grid grid-cols-1 sm:grid-cols-3 gap-6 border-t border-slate-200 dark:border-[#1E232E] pt-8">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <Lock className="h-4 w-4 text-[#2563EB] dark:text-[#3B82F6]" />
                  AES-256-GCM
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Messages are encrypted before leaving your browser with ECDH P-384 key agreement.
                </p>
              </div>
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <MessageSquare className="h-4 w-4 text-[#2563EB] dark:text-[#3B82F6]" />
                  Real-time feed
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Instant notifications, live typing indicators, media uploads, and uncensored posts.
                </p>
              </div>
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <Sparkles className="h-4 w-4 text-[#2563EB] dark:text-[#3B82F6]" />
                  Built-in AI
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Optional drafting studio, caption polish, and thread summaries with zero retention.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Editorial Artwork Panel */}
        <div className="lg:col-span-5 relative min-h-[320px] lg:min-h-full bg-[#12151B] overflow-hidden border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-[#1E232E]">
          <img
            src={AUTH_HERO_URL}
            alt="Precision smoked glass prisms reflecting cobalt and silver light"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent flex flex-col justify-end p-8 sm:p-10">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>Zero-plaintext messaging architecture</span>
            </div>
            <p className="mt-2 font-mono text-xs text-slate-300 tabular-nums">
              ECDH-P384 · HKDF-SHA384 · AES-256-GCM
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
