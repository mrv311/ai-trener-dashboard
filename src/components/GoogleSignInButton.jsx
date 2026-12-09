import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { isGoogleOAuthSupported, startGoogleOAuth } from '../services/googleAuth';
import { useI18n } from '../i18n/I18nContext';

function GoogleLogo({ className = 'w-4 h-4 shrink-0' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export default function GoogleSignInButton({
  migrateGuest = false,
  disabled = false,
  onError,
  className = ''
}) {
  const { tr } = useI18n();
  const [isLoading, setIsLoading] = useState(false);

  if (!isGoogleOAuthSupported()) {
    return null;
  }

  const handleClick = async () => {
    setIsLoading(true);
    try {
      await startGoogleOAuth({ migrateGuest });
    } catch (err) {
      setIsLoading(false);
      onError?.(
        err?.message ||
          tr(
            'Prijava putem Google računa nije uspjela. Pokušajte ponovno.',
            'Google sign-in failed. Please try again.'
          )
      );
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled || isLoading}
      className={`w-full bg-zinc-950 hover:bg-zinc-800/90 text-zinc-100 border border-zinc-700/90 hover:border-zinc-500 py-3 px-4 rounded-xl font-semibold text-xs transition-colors flex items-center justify-center gap-2.5 group cursor-pointer disabled:opacity-50 ${className}`.trim()}
    >
      {isLoading ? (
        <Loader2 className="w-4 h-4 animate-spin text-zinc-300 shrink-0" />
      ) : (
        <GoogleLogo className="w-4 h-4 shrink-0 group-hover:scale-105 transition-transform" />
      )}
      <span>
        {isLoading
          ? tr('Preusmjeravanje na Google...', 'Redirecting to Google...')
          : tr('Nastavi s Googleom', 'Continue with Google')}
      </span>
    </button>
  );
}
