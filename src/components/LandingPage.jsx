import React, { useState, useEffect } from 'react';
import { supabase } from '../services/supabaseClient';
import { startIntervalsOAuth } from '../services/intervalsOAuth';
import GoogleSignInButton from './GoogleSignInButton';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bluetooth,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Download,
  Gamepad2,
  Heart,
  Link as LinkIcon,
  ListChecks,
  Loader2,
  Lock,
  Mail,
  Monitor,
  Play,
  ShieldCheck,
  Sparkles,
  Tv,
  X,
  Zap,
} from 'lucide-react';
import BrandLogo from './BrandLogo';
import LanguageSwitcher from '../i18n/LanguageSwitcher';
import { useI18n } from '../i18n/I18nContext';

// Mini realističan prikaz ErgVibe Cockpita u Hero sekciji (čisti UI preview bez vanjskih slika)
function CockpitPreviewMockup({ tr }) {
  const previewIntervals = [
    { name: tr('Zagrijavanje', 'Warmup'), dur: '10:00', watts: '145 W', zone: 'bg-sky-500', done: true },
    { name: 'Sweet Spot #1', dur: '12:00', watts: '265 W', zone: 'bg-amber-500', done: true },
    { name: tr('Oporavak', 'Recovery'), dur: '3:00', watts: '140 W', zone: 'bg-zinc-500', done: true },
    { name: 'Sweet Spot #2', dur: '07:42', watts: '265 W', zone: 'bg-amber-500', active: true, pct: 36 },
    { name: tr('Oporavak', 'Recovery'), dur: '3:00', watts: '140 W', zone: 'bg-zinc-500' },
    { name: 'Sweet Spot #3', dur: '12:00', watts: '265 W', zone: 'bg-amber-500' },
    { name: tr('Hlađenje', 'Cooldown'), dur: '8:00', watts: '130 W', zone: 'bg-sky-500' },
  ];

  const graphBars = [
    { h: 28, c: 'bg-sky-500/80', w: 'flex-[1.2]' },
    { h: 42, c: 'bg-sky-500/80', w: 'flex-[1.2]' },
    { h: 78, c: 'bg-amber-500/85', w: 'flex-[2.2]' },
    { h: 32, c: 'bg-zinc-500/75', w: 'flex-[0.8]' },
    { h: 78, c: 'bg-amber-500/90', w: 'flex-[2.2]' },
    { h: 32, c: 'bg-zinc-500/50', w: 'flex-[0.8]' },
    { h: 78, c: 'bg-amber-500/50', w: 'flex-[2.2]' },
    { h: 35, c: 'bg-sky-500/45', w: 'flex-[1.4]' },
  ];

  return (
    <div className="relative rounded-2xl bg-zinc-900/95 border border-zinc-800/90 shadow-2xl overflow-hidden select-none">
      {/* Suptilni gornji naglasak */}
      <div className="h-[2px] w-full bg-gradient-to-r from-volt-400/90 via-amber-400/70 to-transparent" />

      {/* Simulirana gornja traka trenažera */}
      <div className="px-3 py-2 border-b border-zinc-800/80 bg-zinc-950/80 flex items-center justify-between gap-2 text-[10px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-200 font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-volt-400" />
            Direto XR · ERG
          </span>
          <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-300 font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            Assioma · PID
          </span>
          <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-300 font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
            HRM
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 font-mono text-[9px] text-zinc-400">
          <span className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-emerald-400">Auto 3s</span>
          <span className="px-1.5 py-0.5 rounded bg-volt-400/15 border border-volt-400/30 text-volt-300">
            {tr('Puni zaslon', 'Fullscreen')}
          </span>
        </div>
      </div>

      {/* Glavni 3-stupačni cockpit preview */}
      <div className="p-2.5 sm:p-3 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-[148px_minmax(0,1fr)_96px] gap-2">
          {/* Lijevi Zwift-stil popis intervala */}
          <div className="hidden sm:flex flex-col rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-1.5 space-y-1">
            <div className="flex items-center justify-between px-1 pb-1 border-b border-zinc-800/70">
              <span className="text-[9px] font-medium uppercase tracking-wider text-zinc-400">
                {tr('Intervali', 'Intervals')}
              </span>
              <span className="font-mono text-[9px] text-emerald-400 font-semibold">3/7 ✓</span>
            </div>
            {previewIntervals.slice(0, 5).map((item, idx) => (
              <div
                key={idx}
                className={`relative overflow-hidden rounded-md px-1.5 py-1 flex items-center gap-1.5 border ${
                  item.active
                    ? 'bg-zinc-850 border-volt-400/45'
                    : item.done
                    ? 'bg-zinc-950/60 border-zinc-800/60'
                    : 'bg-zinc-950/80 border-zinc-800/50'
                }`}
              >
                {item.active && (
                  <div
                    className="absolute inset-y-0 left-0 bg-volt-400/10"
                    style={{ width: `${item.pct}%` }}
                  />
                )}
                <span className={`relative z-10 w-[2px] h-5 rounded-full shrink-0 ${item.zone}`} />
                <div className="relative z-10 min-w-0 flex-1 leading-tight">
                  <div className={`text-[9px] truncate ${item.active ? 'font-semibold text-zinc-100' : 'text-zinc-300'}`}>
                    {item.name}
                  </div>
                  <div className="flex items-center justify-between font-mono text-[8px] text-zinc-500 mt-0.5">
                    <span>{item.watts}</span>
                    <span className={item.active ? 'text-volt-400 font-bold' : ''}>{item.dur}</span>
                  </div>
                </div>
                {item.done ? (
                  <span className="relative z-10 w-3.5 h-3.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-400 flex items-center justify-center shrink-0">
                    <Check className="w-2 h-2 stroke-[3]" />
                  </span>
                ) : item.active ? (
                  <span className="relative z-10 w-1.5 h-1.5 rounded-full bg-volt-400 shrink-0" />
                ) : null}
              </div>
            ))}
          </div>

          {/* Srednja kartica snage */}
          <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 p-3 flex flex-col justify-between relative overflow-hidden">
            <div className="absolute top-0 left-0 right-0 h-[2px] bg-amber-500" />
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-zinc-400 font-medium uppercase tracking-wider">
                {tr('PM Snaga', 'PM Power')}
              </span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-volt-400/15 text-volt-300 border border-volt-400/30 font-semibold">
                ERG · 100%
              </span>
            </div>

            <div className="flex items-baseline justify-center gap-1.5 my-3">
              <span className="font-display font-bold text-5xl sm:text-6xl leading-none telemetry-num text-volt-400">
                266
              </span>
              <div className="flex flex-col">
                <span className="font-mono text-sm font-semibold text-zinc-500 leading-none">W</span>
                <span className="font-mono text-[9px] text-zinc-400 mt-1">3.64 W/kg</span>
              </div>
            </div>

            <div className="rounded-lg bg-zinc-900/90 border border-zinc-800/80 px-2.5 py-1.5 space-y-1.5">
              <div className="flex items-center justify-between font-mono text-[9px]">
                <span className="text-zinc-400">
                  {tr('Cilj', 'Target')} <strong className="text-zinc-100">265 W</strong>
                </span>
                <span className="px-1.5 py-0.5 rounded bg-volt-400/10 text-volt-400 border border-volt-400/30 font-semibold">
                  LOCKED (+1W)
                </span>
                <span className="text-zinc-400">
                  {tr('Slj.', 'Next')} <strong className="text-zinc-300">140 W</strong>
                </span>
              </div>
              <div className="relative h-1.5 w-full rounded-full bg-zinc-950 overflow-hidden">
                <div className="absolute inset-y-0 left-[38%] right-[38%] bg-volt-400/20" />
                <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 left-[52%] w-2.5 h-2.5 rounded-full bg-volt-400" />
              </div>
            </div>
          </div>

          {/* Desni stupac: Puls & Kadenca */}
          <div className="grid grid-cols-2 sm:grid-cols-1 gap-2">
            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 p-2.5 flex flex-col justify-between">
              <span className="text-[9px] text-zinc-400 uppercase tracking-wider flex items-center gap-1">
                <Heart className="w-3 h-3 text-rose-500" /> {tr('Puls', 'HR')}
              </span>
              <div className="flex items-baseline justify-center gap-1 my-1">
                <span className="font-display font-bold text-2xl sm:text-3xl leading-none telemetry-num text-zinc-100">
                  156
                </span>
                <span className="font-mono text-[9px] text-zinc-500">BPM</span>
              </div>
            </div>
            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 p-2.5 flex flex-col justify-between">
              <span className="text-[9px] text-zinc-400 uppercase tracking-wider flex items-center gap-1">
                <Zap className="w-3 h-3 text-volt-400" /> {tr('Kadenca', 'Cad')}
              </span>
              <div className="flex items-baseline justify-center gap-1 my-1">
                <span className="font-display font-bold text-2xl sm:text-3xl leading-none telemetry-num text-zinc-100">
                  91
                </span>
                <span className="font-mono text-[9px] text-zinc-500">RPM</span>
              </div>
            </div>
          </div>
        </div>

        {/* Coggan mini traka */}
        <div className="grid grid-cols-4 divide-x divide-zinc-800/80 rounded-lg bg-zinc-950/75 border border-zinc-800/80 py-1.5 text-center font-mono text-[10px]">
          <div><span className="text-zinc-500 mr-1">NP</span><strong className="text-zinc-100">242 W</strong></div>
          <div><span className="text-zinc-500 mr-1">IF</span><strong className="text-zinc-100">0.86</strong></div>
          <div><span className="text-zinc-500 mr-1">TSS</span><strong className="text-volt-400">44</strong></div>
          <div><span className="text-zinc-500 mr-1">WORK</span><strong className="text-zinc-100">412 kJ</strong></div>
        </div>

        {/* Donji grafikon snage */}
        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 p-2.5">
          <div className="flex items-center justify-between text-[10px] mb-2">
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-md bg-volt-400 text-zinc-950 flex items-center justify-center">
                <Play className="w-3 h-3 fill-current ml-0.5" />
              </span>
              <span className="font-semibold text-zinc-100">Sweet Spot #2</span>
              <span className="font-mono text-volt-400">@90% FTP</span>
            </div>
            <span className="font-mono font-bold text-volt-400 text-xs">07:42</span>
          </div>
          <div className="relative h-16 flex items-end gap-0.5 px-0.5">
            {graphBars.map((bar, idx) => (
              <div
                key={idx}
                className={`${bar.w} ${bar.c} rounded-t-sm`}
                style={{ height: `${bar.h}%` }}
              />
            ))}
            {/* Linija 100% FTP */}
            <div className="absolute bottom-[68%] inset-x-0 border-b border-dashed border-zinc-500/40 pointer-events-none" />
            {/* Playhead */}
            <div className="absolute inset-y-0 left-[52%] w-[2px] bg-volt-400 pointer-events-none" />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LandingPage({
  onGuestLogin,
  authNotice,
  onClearNotice,
  onOpenDesktopModal,
  isReturningUser = false,
  onReturnToApp = null,
}) {
  const { tr } = useI18n();
  const [showAuthModal, setShowAuthModal] = useState(Boolean(authNotice));
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [isIntervalsLoading, setIsIntervalsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [openFaqIdx, setOpenFaqIdx] = useState(0);

  // Automatski otvori prozor prijave ako postoji povratna obavijest s OAuth-a
  useEffect(() => {
    if (authNotice) {
      setShowAuthModal(true);
    }
  }, [authNotice]);

  // Zatvori modal ili overlay na Escape
  useEffect(() => {
    if (!showAuthModal && !(isReturningUser && onReturnToApp)) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (showAuthModal) {
          setShowAuthModal(false);
        } else if (isReturningUser && onReturnToApp) {
          onReturnToApp();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showAuthModal, isReturningUser, onReturnToApp]);

  const openSignIn = (loginMode = true) => {
    setIsLogin(loginMode);
    setErrorMsg('');
    setSuccessMsg('');
    setShowAuthModal(true);
  };

  const handleAuth = async (e) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      if (isLogin) {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
        if (data?.user && !data?.session) {
          setSuccessMsg(
            tr(
              'Registracija uspješna! Provjeri email (i Spam mapu) za potvrdu računa, pa se prijavi.',
              'Registration successful! Check your email (and Spam folder) to verify your account, then sign in.'
            )
          );
          setIsLogin(true);
        }
      }
    } catch (err) {
      setErrorMsg(
        err.message === 'Invalid login credentials'
          ? tr('Pogrešan email ili lozinka.', 'Invalid email or password.')
          : err.message
      );
    } finally {
      setLoading(false);
    }
  };

  const features = [
    {
      icon: Bluetooth,
      title: tr('FTMS ERG & 24-brzinski Virtual Shifting', 'FTMS ERG & 24-Speed Virtual Shifting'),
      desc: tr(
        'Izravno upravljanje pametnim trenažerom iz preglednika (ERG mod za strukturirane treninge ili 24 virtualne brzine za slobodnu vožnju uz Zwift Click / Play / Ride i OpenBikeControl).',
        'Direct Web Bluetooth control for smart trainers — rock-solid ERG mode for structured workouts or 24 virtual gears with Zwift Click / Play / Ride and OpenBikeControl.'
      ),
    },
    {
      icon: Cpu,
      title: tr('Power Match PID za vanjske pedale', 'Power Match PID for Power Meters'),
      desc: tr(
        'Voziš s Assioma, Garmin Rally ili Quarq pedalama? Ugrađeni PID kontroler u realnom vremenu usklađuje otpor trenažera sa snagom pedala — uključujući ×2 podršku za jednostrane pedale.',
        'Riding with Assioma, Garmin Rally, or Quarq pedals? The built-in PID controller locks trainer resistance to your pedal power in real time, including ×2 single-sided UNO support.'
      ),
    },
    {
      icon: ListChecks,
      title: tr('Pametni Cockpit & TV Puni zaslon', 'Smart Cockpit & Garage TV Mode'),
      desc: tr(
        'Zwift-stil popis intervala s kvačicama za odrađene blokove, 3s Auto-Pause kad prestaneš pedalirati, sažetak nakon svakog intervala, +5/+10 min hlađenje i jasan prikaz za TV u garaži.',
        'Zwift-style interval checklist with completion checkmarks, 3s Auto-Pause when you stop pedaling, post-interval summary cards, +5/+10 min cooldown extend, and garage TV fullscreen.'
      ),
    },
    {
      icon: Sparkles,
      title: tr('AI Fiziolog & Planer treninga', 'AI Physiologist & Plan Builder'),
      desc: tr(
        'Osobni AI trener s uvidom u tvoj FTP, zabilježene vožnje, zonsku raspodjelu i formu (CTL/ATL/TSB). Traži pojedinačni trening ili višetjedni plan direktno u kalendar.',
        'Personal AI cycling coach with context on your FTP, ride history, and CTL/ATL/TSB fitness. Generate single sessions or multi-week training blocks straight to your calendar.'
      ),
    },
    {
      icon: Calendar,
      title: tr('Kalendar, Knjižnica & Analitika', 'Calendar, Library & PMC Analytics'),
      desc: tr(
        '250+ gotovih treninga, uvoz vlastitih .ZWO i .ERG datoteka, drag & drop kalendar, Performance Management Chart (Fitness, Fatigue, Form) te detaljna analiza snage, EF-a i Pw:HR-a.',
        '250+ structured workouts, .ZWO and .ERG file import, drag-and-drop calendar, Performance Management Chart (Fitness, Fatigue, Form), and deep power, EF & Pw:HR analytics.'
      ),
    },
    {
      icon: Monitor,
      title: tr('Intervals.icu, Strava & Windows Mini-HUD', 'Intervals.icu, Strava & Desktop Mini-HUD'),
      desc: tr(
        'Dvosmjerna sinkronizacija kalendara i vožnji s Intervals.icu, upload na Stravu, izvoz standardnog .FIT/.TCX-a te Windows Desktop verzija s lebdećom Mini-HUD trakom iznad YouTubea.',
        'Two-way calendar and ride sync with Intervals.icu, Strava upload, standard .FIT/.TCX export, plus a Windows Desktop app with an edge-to-edge Mini-HUD bar over YouTube or Netflix.'
      ),
    },
  ];

  const steps = [
    {
      num: '01',
      title: tr('Postavi FTP ili poveži Intervals.icu', 'Set Your FTP or Link Intervals.icu'),
      desc: tr(
        'Kreni odmah kao Gost u 1 klik ili se prijavi putem Intervals.icu računa — tvoj FTP, težina, povijest vožnji i planirani treninzi povlače se automatski.',
        'Jump straight in as a Guest in 1 click, or sign in with Intervals.icu to automatically pull your FTP, weight, ride history, and scheduled workouts.'
      ),
    },
    {
      num: '02',
      title: tr('Odaberi trening iz Knjižnice ili AI Planera', 'Pick a Workout or Build with AI'),
      desc: tr(
        'Izaberi iz 250+ strukturiranih treninga po kategoriji i trajanju, povuci vlastiti .ZWO/.ERG file ili zamoli AI Trenera da ti složi trening za današnju formu.',
        'Choose from 250+ structured workouts by zone and duration, drop in your own .ZWO/.ERG file, or ask the AI Coach to build a session tailored to your form.'
      ),
    },
    {
      num: '03',
      title: tr('Spoji Bluetooth trenažer i vozi', 'Pair Bluetooth Trainer & Ride'),
      desc: tr(
        'Klikni na Trenažer (i po želji PowerMeter, Puls ili Zwift Click), pokreni Play i fokusiraj se na watte. Na kraju trening spremi u oblak, na Intervals.icu, Stravu ili preuzmi .FIT.',
        'Click Trainer (plus optional PowerMeter, HR, or Zwift Click), hit Play, and lock onto your watts. Save to cloud, Intervals.icu, Strava, or download a native .FIT file.'
      ),
    },
  ];

  const faqs = [
    {
      q: tr('Je li ErgVibe stvarno besplatan i moram li raditi račun?', 'Is ErgVibe really free, and do I need an account?'),
      a: tr(
        'Da — ErgVibe je potpuno besplatan bez mjesečne pretplate. Možeš ga odmah koristiti kao Gost (sve se sprema lokalno u pregledniku), a besplatni račun ili Intervals.icu prijava daju ti sinkronizaciju između računala, laptopa i mobitela.',
        'Yes — ErgVibe is completely free with no subscription. You can start immediately as a Guest (stored locally in your browser), or sign in with Intervals.icu / email to sync across devices.'
      ),
    },
    {
      q: tr('Trebam li Intervals.icu ili Stravu da bih trenirao?', 'Do I need Intervals.icu or Strava to train?'),
      a: tr(
        'Ne. ErgVibe radi 100% samostalno sa svojim kalendarom, knjižnicom treninga i .FIT/.TCX izvozom. Povezivanje s Intervals.icu i Stravom potpuno je opcionalno za one koji žele automatski sync.',
        'Not at all. ErgVibe runs 100% standalone with its own calendar, workout library, and .FIT/.TCX export. Connecting Intervals.icu or Strava is completely optional.'
      ),
    },
    {
      q: tr('Koji preglednik ili aplikaciju trebam za Bluetooth trenažer?', 'Which browser or app do I need for Bluetooth trainers?'),
      a: tr(
        'Web Bluetooth radi nativno u Google Chrome, Microsoft Edge i Brave preglednicima (Windows, macOS, Linux, Android) te u našoj ErgVibe Windows Desktop aplikaciji. Safari na iPhoneu/iPadu ne podržava Web Bluetooth (tamo radi npr. Bluefy preglednik).',
        'Web Bluetooth works natively in Google Chrome, Microsoft Edge, and Brave (Windows, macOS, Linux, Android) and in our ErgVibe Windows Desktop app. Apple Safari does not support Web Bluetooth (on iOS, use Bluefy).'
      ),
    },
    {
      q: tr('Koja je prednost Windows Desktop aplikacije?', 'Why use the Windows Desktop app?'),
      a: tr(
        'Windows Desktop verzija donosi rub-do-ruba Mini-HUD traku koja stoji uvijek iznad YouTubea, Netflixa ili filma dok voziš, te brži Auto-BLE reconnect koji automatski pamti i spaja tvoje senzore bez klikanja po izborniku.',
        'The Windows Desktop app adds an edge-to-edge Mini-HUD overlay that floats above YouTube, Netflix, or movies while you ride, plus seamless Auto-BLE reconnection for your saved sensors.'
      ),
    },
    {
      q: tr('Što ako mi se ugasi preglednik ili pukne veza usred treninga?', 'What if my browser crashes or disconnects mid-workout?'),
      a: tr(
        'ErgVibe ima ugrađenu „Crnu kutiju“ (lokalni autosave svake sekunde). Ako se kartica slučajno zatvori ili računalo restartira, pri idućem otvaranju dobivaš opciju nastavka treninga točno tamo gdje si stao bez gubitka podataka.',
        'ErgVibe includes a built-in Black Box local autosave. If a tab closes or your PC restarts mid-ride, you can resume right where you left off without losing telemetry.'
      ),
    },
  ];

  return (
    <div className="min-h-screen bg-zinc-950 bg-telemetry-grid text-zinc-200 font-sans selection:bg-volt-400 selection:text-zinc-950">
      {/* STICKY TOP NAVBAR */}
      <header className="sticky top-0 z-40 bg-zinc-950/85 backdrop-blur-md border-b border-zinc-800/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <a href="#top" className="flex items-center gap-2.5 shrink-0">
            <BrandLogo size={30} />
            <span className="font-display font-bold text-lg tracking-wide uppercase text-zinc-100 leading-none">
              ERG<span className="text-volt-400">VIBE</span>
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-zinc-400">
            <a href="#features" className="hover:text-zinc-100 transition-colors">
              {tr('Mogućnosti', 'Features')}
            </a>
            <a href="#quickstart" className="hover:text-zinc-100 transition-colors">
              {tr('Kako početi', 'Quick Start')}
            </a>
            <a href="#hardware" className="hover:text-zinc-100 transition-colors">
              {tr('Oprema', 'Hardware')}
            </a>
            <a href="#faq" className="hover:text-zinc-100 transition-colors">
              {tr('Česta pitanja', 'FAQ')}
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <LanguageSwitcher className="hidden sm:inline-flex" />
            <LanguageSwitcher compact className="sm:hidden" />

            {onOpenDesktopModal && (
              <button
                type="button"
                onClick={onOpenDesktopModal}
                className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-850 text-zinc-300 hover:text-zinc-100 border border-zinc-800 text-xs font-medium transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-volt-400" />
                <span>Desktop</span>
              </button>
            )}

            {isReturningUser && onReturnToApp ? (
              <button
                type="button"
                onClick={onReturnToApp}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 text-xs font-semibold transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{tr('Povratak u aplikaciju', 'Back to App')}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => openSignIn(true)}
                  className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-850 text-zinc-200 border border-zinc-800 hover:border-zinc-700 text-xs font-medium transition-colors"
                >
                  {tr('Prijava', 'Sign In')}
                </button>

                {onGuestLogin && (
                  <button
                    type="button"
                    onClick={onGuestLogin}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 text-xs font-semibold transition-colors"
                  >
                    <span>{tr('Kreni besplatno', 'Start Free')}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      {/* HERO SEKCIJA */}
      <section id="top" className="max-w-7xl mx-auto px-4 sm:px-6 pt-10 pb-16 md:pt-14 md:pb-20">
        {authNotice && !showAuthModal && (
          <div
            className={`mb-6 rounded-xl px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 border ${
              authNotice.type === 'error'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
            }`}
          >
            <span>{authNotice.text}</span>
            {onClearNotice && (
              <button type="button" onClick={onClearNotice} className="text-zinc-400 hover:text-zinc-100">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          {/* Lijeva strana: poruka i CTA */}
          <div className="lg:col-span-6 space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-zinc-900/90 border border-zinc-800 text-[11px] font-medium text-zinc-300">
              <span className="w-1.5 h-1.5 rounded-full bg-volt-400" />
              <span>
                {tr(
                  'Besplatno · Bez pretplate · Preglednik & Windows Desktop',
                  'Free · Zero subscription · Browser & Windows Desktop'
                )}
              </span>
            </div>

            <h1 className="text-3xl sm:text-5xl font-sans font-bold tracking-tight text-zinc-50 leading-[1.08]">
              {tr('Pametni trenažer u pregledniku.', 'Your smart trainer cockpit.')}{' '}
              <span className="text-volt-400">
                {tr('Preciznost bez suvišne magle.', 'Pro control, zero fluff.')}
              </span>
            </h1>

            <p className="text-zinc-400 text-sm sm:text-base leading-relaxed max-w-xl">
              {tr(
                'Izravno Bluetooth upravljanje trenažerom (ERG i 24 virtualne brzine za Zwift Click), Power Match PID za vanjske pedale, AI trener, kalendar i sinkronizacija s Intervals.icu — spremno za vožnju u par sekundi.',
                'Direct Web Bluetooth trainer control (ERG and 24 virtual gears for Zwift Click), PID Power Match for pedals, AI cycling coach, calendar, and 1-click Intervals.icu sync — ready to ride in seconds.'
              )}
            </p>

            {/* Glavni CTA gumbi */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {isReturningUser && onReturnToApp ? (
                <button
                  type="button"
                  onClick={onReturnToApp}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-semibold text-sm transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{tr('Povratak u aplikaciju', 'Back to App')}</span>
                </button>
              ) : (
                <>
                  {onGuestLogin && (
                    <button
                      type="button"
                      onClick={onGuestLogin}
                      className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-semibold text-sm transition-colors"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      <span>{tr('Isprobaj odmah bez računa', 'Try Now Without Account')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => openSignIn(true)}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-850 text-zinc-100 border border-zinc-700/90 hover:border-volt-400/50 font-semibold text-sm transition-colors"
                  >
                    <LinkIcon className="w-4 h-4 text-volt-400" />
                    <span>{tr('Prijava / Intervals.icu', 'Sign In / Intervals.icu')}</span>
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-xs text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                {tr('Nije potrebna registracija', 'No account required')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                {tr('250+ treninga + ZWO/ERG uvoz', '250+ workouts + ZWO/ERG import')}
              </span>
              {onOpenDesktopModal && (
                <button
                  type="button"
                  onClick={onOpenDesktopModal}
                  className="inline-flex items-center gap-1.5 text-zinc-300 hover:text-volt-300 transition-colors underline underline-offset-4 decoration-zinc-700"
                >
                  <Download className="w-3.5 h-3.5 text-volt-400" />
                  {tr('Preuzmi Windows Desktop App', 'Download Windows Desktop App')}
                </button>
              )}
            </div>
          </div>

          {/* Desna strana: Live UI pregled Cockpita */}
          <div className="lg:col-span-6">
            <CockpitPreviewMockup tr={tr} />
          </div>
        </div>
      </section>

      {/* BRZA TRAKA INTEGRACIJA & STANDARDI */}
      <section className="border-y border-zinc-800/80 bg-zinc-900/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-center sm:justify-between gap-x-6 gap-y-2 text-xs font-mono text-zinc-400">
          <span className="text-zinc-500 uppercase tracking-wider text-[10px]">
            {tr('Kompatibilno sa:', 'Works seamlessly with:')}
          </span>
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1.5 text-zinc-300 font-medium">
            <span>Intervals.icu</span>
            <span className="text-zinc-700">·</span>
            <span>Strava</span>
            <span className="text-zinc-700">·</span>
            <span>Garmin .FIT</span>
            <span className="text-zinc-700">·</span>
            <span>Zwift Click / Play</span>
            <span className="text-zinc-700">·</span>
            <span>OpenBikeControl</span>
            <span className="text-zinc-700">·</span>
            <span>FTMS &amp; BLE PM</span>
          </div>
        </div>
      </section>

      {/* SEKCIJA 1: MOGUĆNOSTI (BENTO GRID) */}
      <section id="features" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 md:py-20">
        <div className="max-w-2xl mb-10">
          <span className="text-xs font-medium uppercase tracking-wider text-volt-400">
            {tr('Mogućnosti aplikacije', 'Core Capabilities')}
          </span>
          <h2 className="text-2xl sm:text-3xl font-sans font-bold tracking-tight text-zinc-100 mt-1.5">
            {tr('Sve što ozbiljan indoor trening traži — na jednom mjestu', 'Everything serious indoor training needs — in one place')}
          </h2>
          <p className="text-sm text-zinc-400 mt-2 leading-relaxed">
            {tr(
              'Dizajnirano za bicikliste koji žele čist, pouzdan i brz alat za strukturirane treninge bez 3D igrica koje troše grafičku karticu.',
              'Built for cyclists who want a crisp, reliable, distraction-free workout cockpit without heavy 3D worlds or monthly fees.'
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {features.map((feat, idx) => {
            const Icon = feat.icon;
            return (
              <div
                key={idx}
                className="carbon-panel rounded-xl p-5 flex flex-col gap-3 hover:border-zinc-700 transition-colors"
              >
                <div className="w-9 h-9 rounded-lg bg-zinc-950 border border-zinc-800 text-volt-400 flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="text-base font-sans font-semibold text-zinc-100 leading-snug">
                  {feat.title}
                </h3>
                <p className="text-xs sm:text-[13px] text-zinc-400 leading-relaxed">
                  {feat.desc}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* SEKCIJA 2: KAKO POČETI U 3 KORAKA (Vodič za nove korisnike) */}
      <section id="quickstart" className="border-y border-zinc-800/80 bg-zinc-900/30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 md:py-20">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
            <div className="max-w-2xl">
              <span className="text-xs font-medium uppercase tracking-wider text-volt-400">
                {tr('Vodič za nove korisnike', 'New Rider Guide')}
              </span>
              <h2 className="text-2xl sm:text-3xl font-sans font-bold tracking-tight text-zinc-100 mt-1.5">
                {tr('Od otvaranja do prvog intervala za manje od 2 minute', 'From first visit to first interval in under 2 minutes')}
              </h2>
            </div>
            {onGuestLogin && (
              <button
                type="button"
                onClick={onGuestLogin}
                className="self-start md:self-auto inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-850 text-zinc-100 border border-zinc-700 text-xs font-semibold transition-colors"
              >
                <span>{tr('Otvori aplikaciju odmah', 'Open App Now')}</span>
                <ArrowRight className="w-3.5 h-3.5 text-volt-400" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {steps.map((step) => (
              <div
                key={step.num}
                className="rounded-xl bg-zinc-900/90 border border-zinc-800/90 p-5 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-volt-400 bg-volt-400/10 border border-volt-400/25 px-2.5 py-1 rounded-md">
                    {tr('KORAK', 'STEP')} {step.num}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-zinc-100">{step.title}</h3>
                <p className="text-xs sm:text-[13px] text-zinc-400 leading-relaxed">{step.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SEKCIJA 3: PODRŽANA OPREMA I PLATFORME */}
      <section id="hardware" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 md:py-20">
        <div className="max-w-2xl mb-10">
          <span className="text-xs font-medium uppercase tracking-wider text-volt-400">
            {tr('Oprema & Kompatibilnost', 'Hardware & Platforms')}
          </span>
          <h2 className="text-2xl sm:text-3xl font-sans font-bold tracking-tight text-zinc-100 mt-1.5">
            {tr('Radi s opremom koju već imaš u garaži', 'Works with the gear already in your pain cave')}
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="carbon-panel rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2.5">
              <Activity className="w-5 h-5 text-volt-400 shrink-0" />
              <h3 className="font-semibold text-zinc-100 text-sm">
                {tr('Trenažeri, PowerMeteri & Puls', 'Trainers, Power Meters & HR')}
              </h3>
            </div>
            <ul className="space-y-2 text-xs text-zinc-400">
              <li className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span>{tr('Svi BLE FTMS trenažeri (Elite Direto/Suito, Wahoo Kickr, Tacx Neo/Flux, JetBlack, Magene…)', 'All BLE FTMS trainers (Elite Direto/Suito, Wahoo Kickr, Tacx Neo/Flux, JetBlack, Magene…)')}</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span>{tr('BLE mjerači snage (Favero Assioma UNO/DUO, Garmin Rally, Stages, 4iiii, Quarq)', 'BLE power meters (Favero Assioma UNO/DUO, Garmin Rally, Stages, 4iiii, Quarq)')}</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span>{tr('Svi standardni Bluetooth Heart Rate pojasevi i optički senzori', 'All standard Bluetooth Heart Rate straps and optical armbands')}</span>
              </li>
            </ul>
          </div>

          <div className="carbon-panel rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2.5">
              <Gamepad2 className="w-5 h-5 text-sky-400 shrink-0" />
              <h3 className="font-semibold text-zinc-100 text-sm">
                {tr('Kontroleri & Virtualni mjenjač', 'Controllers & Virtual Shifting')}
              </h3>
            </div>
            <ul className="space-y-2 text-xs text-zinc-400">
              <li className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span>{tr('Zwift Click, Zwift Play i Zwift Ride — mijenjanje 24 brzine ili ±2% ERG intenziteta s volana', 'Zwift Click, Zwift Play, and Zwift Ride — shift 24 virtual gears or ±2% ERG bias from the bars')}</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span>{tr('OpenBikeControl (OBC) za Di2, SRAM AXS, BikeControl i kompatibilne gumbe uz haptiku', 'OpenBikeControl (OBC) for Di2, SRAM AXS, BikeControl, and compatible remotes with haptics')}</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span>{tr('Brze tipke tipkovnice (Space, S, M, F, P, +/-) za TV ili laptop u garaži', 'Full keyboard shortcuts (Space, S, M, F, P, +/-) for garage TVs and laptops')}</span>
              </li>
            </ul>
          </div>

          <div className="carbon-panel rounded-xl p-5 space-y-3 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center gap-2.5">
                <Tv className="w-5 h-5 text-volt-400 shrink-0" />
                <h3 className="font-semibold text-zinc-100 text-sm">
                  {tr('Preglednici & Windows Desktop App', 'Browsers & Windows Desktop App')}
                </h3>
              </div>
              <ul className="space-y-2 text-xs text-zinc-400">
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{tr('Chrome, Edge i Brave na Windows, macOS, Linux i Android uređajima', 'Chrome, Edge, and Brave on Windows, macOS, Linux, and Android')}</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{tr('Prilagođeno za HD Ready (1280×720) i Full HD TV zaslone s načinom Punog zaslona', 'Optimized for HD Ready (1280×720) and Full HD garage TVs with dedicated Fullscreen mode')}</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{tr('Windows Desktop App: Mini-HUD iznad filmova/YouTubea + automatski BLE reconnect', 'Windows Desktop App: Mini-HUD over movies/YouTube + automatic BLE reconnect')}</span>
                </li>
              </ul>
            </div>

            {onOpenDesktopModal && (
              <button
                type="button"
                onClick={onOpenDesktopModal}
                className="w-full mt-2 inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-850 text-zinc-100 border border-zinc-800 hover:border-zinc-700 text-xs font-semibold transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-volt-400" />
                <span>{tr('Preuzmi ErgVibe Desktop (Windows)', 'Download ErgVibe Desktop (Windows)')}</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* SEKCIJA 4: ČESTA PITANJA (FAQ) */}
      <section id="faq" className="border-t border-zinc-800/80 bg-zinc-900/25">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-16 md:py-20">
          <div className="text-center mb-10">
            <span className="text-xs font-medium uppercase tracking-wider text-volt-400">
              {tr('Česta pitanja', 'FAQ')}
            </span>
            <h2 className="text-2xl sm:text-3xl font-sans font-bold tracking-tight text-zinc-100 mt-1.5">
              {tr('Sve što te može zanimati prije prve vožnje', 'Everything you might wonder before your first ride')}
            </h2>
          </div>

          <div className="space-y-2.5">
            {faqs.map((item, idx) => {
              const isOpen = openFaqIdx === idx;
              return (
                <div
                  key={idx}
                  className="rounded-xl bg-zinc-900/90 border border-zinc-800/90 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setOpenFaqIdx(isOpen ? -1 : idx)}
                    className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 hover:bg-zinc-850/60 transition-colors"
                  >
                    <span className="text-sm font-semibold text-zinc-100">{item.q}</span>
                    <ChevronDown
                      className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform duration-200 ${
                        isOpen ? 'rotate-180 text-volt-400' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-xs sm:text-sm text-zinc-400 leading-relaxed border-t border-zinc-800/60 pt-3">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ZAVRŠNI CTA BANNER */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-14">
        <div className="carbon-panel rounded-2xl p-7 sm:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-volt-400/90 via-volt-400/20 to-transparent" />
          <div className="max-w-xl">
            <h2 className="text-2xl sm:text-3xl font-sans font-bold tracking-tight text-zinc-100">
              {tr('Spreman za sljedeći trening?', 'Ready for your next workout?')}
            </h2>
            <p className="text-sm text-zinc-400 mt-1.5 leading-relaxed">
              {tr(
                'Otvori aplikaciju bez registracije ili se prijavi putem Intervals.icu računa i odmah pokreni svoj današnji trening.',
                'Launch the app right away with zero sign-up, or connect Intervals.icu to sync your training calendar immediately.'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {isReturningUser && onReturnToApp ? (
              <button
                type="button"
                onClick={onReturnToApp}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-semibold text-sm transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{tr('Povratak u aplikaciju', 'Back to App')}</span>
              </button>
            ) : (
              <>
                {onGuestLogin && (
                  <button
                    type="button"
                    onClick={onGuestLogin}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-semibold text-sm transition-colors"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>{tr('Kreni odmah (Gost)', 'Start Now (Guest)')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openSignIn(true)}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-zinc-950 hover:bg-zinc-850 text-zinc-100 border border-zinc-700 font-semibold text-sm transition-colors"
                >
                  <LinkIcon className="w-4 h-4 text-volt-400" />
                  <span>{tr('Prijava / Registracija', 'Sign In / Sign Up')}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="border-t border-zinc-800/80 py-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500">
          <div className="flex items-center gap-2">
            <BrandLogo size={20} />
            <span className="font-display font-bold uppercase tracking-wide text-zinc-300">
              ERG<span className="text-volt-400">VIBE</span>
            </span>
            <span>·</span>
            <span>{tr('Indoor Cycling Telemetry & AI Coach', 'Indoor Cycling Telemetry & AI Coach')}</span>
          </div>
          <div className="flex items-center gap-4">
            <a
              href="/privacy.html"
              target="_blank"
              rel="noopener noreferrer"
              className="text-zinc-400 hover:text-zinc-200 underline-offset-4 hover:underline transition-colors"
            >
              {tr('Pravila privatnosti', 'Privacy Policy')}
            </a>
            <span className="inline-flex items-center gap-1.5 text-zinc-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500/80" />
              {tr('Lokalni autosave · .FIT izvoz', 'Local autosave · .FIT export')}
            </span>
          </div>
        </div>
      </footer>

      {/* MODAL ZA PRIJAVU / REGISTRACIJU (Google OAuth + Intervals.icu OAuth + Email + Gost) */}
      {showAuthModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setShowAuthModal(false)}
        >
          <div
            className="w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl p-6 sm:p-7 relative animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowAuthModal(false)}
              aria-label={tr('Zatvori', 'Close')}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-zinc-500 hover:text-zinc-100 hover:bg-zinc-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="mb-5 pr-8">
              <div className="flex items-center gap-2 mb-3">
                <BrandLogo size={26} />
                <span className="font-display font-bold text-base tracking-wide uppercase text-zinc-100">
                  ERG<span className="text-volt-400">VIBE</span>
                </span>
              </div>
              <h2 className="font-sans font-semibold text-xl tracking-tight text-zinc-100">
                {isLogin ? tr('Prijava u Cockpit', 'Sign In to Cockpit') : tr('Kreiraj ErgVibe račun', 'Create ErgVibe Account')}
              </h2>
              <p className="text-zinc-400 text-xs mt-1 leading-relaxed">
                {isLogin
                  ? tr(
                      'Sinkroniziraj profil, FTP i povijest treninga u oblaku.',
                      'Sync your profile, FTP, and training history in the cloud.'
                    )
                  : tr(
                      'Besplatna registracija za trajnu pohranu vožnji na svim uređajima.',
                      'Free account to store your workouts and telemetry across devices.'
                    )}
              </p>
            </div>

            {authNotice && (
              <div
                className={`mb-4 text-xs font-semibold p-3 rounded-lg flex items-start gap-2.5 ${
                  authNotice.type === 'error'
                    ? 'bg-rose-500/10 border border-rose-500/25 text-rose-400'
                    : authNotice.type === 'success'
                    ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-400'
                    : 'bg-volt-400/10 border border-volt-400/25 text-volt-400'
                }`}
              >
                {authNotice.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                ) : authNotice.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin" />
                )}
                <div className="flex-1 min-w-0">
                  <p>{authNotice.text}</p>
                </div>
                {onClearNotice && (
                  <button type="button" onClick={onClearNotice} className="text-zinc-500 hover:text-zinc-200 shrink-0">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* 1-klik OAuth prijava (Google + Intervals.icu) */}
            <div className="space-y-2.5 mb-4">
              <GoogleSignInButton
                disabled={loading || isIntervalsLoading}
                onError={(msg) => setErrorMsg(msg)}
              />
              <button
                type="button"
                onClick={() => {
                  setIsIntervalsLoading(true);
                  startIntervalsOAuth();
                }}
                disabled={loading || isIntervalsLoading}
                className="w-full bg-zinc-950 hover:bg-zinc-850 text-zinc-100 border border-zinc-700/90 hover:border-volt-400/50 py-3 px-4 rounded-xl font-semibold text-xs transition-colors flex items-center justify-center gap-2.5 group cursor-pointer disabled:opacity-50"
              >
                {isIntervalsLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-volt-400" />
                ) : (
                  <LinkIcon className="w-4 h-4 text-volt-400 group-hover:scale-105 transition-transform" />
                )}
                <span>
                  {isIntervalsLoading
                    ? tr('Preusmjeravanje...', 'Redirecting...')
                    : tr('Prijavi se putem Intervals.icu', 'Sign in with Intervals.icu')}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-3 mb-4">
              <div className="h-px bg-zinc-800 flex-1" />
              <span className="text-[11px] text-zinc-500">
                {tr('ili klasičnim računom', 'or with email')}
              </span>
              <div className="h-px bg-zinc-800 flex-1" />
            </div>

            <form onSubmit={handleAuth} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  {tr('Email adresa', 'Email address')}
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={tr('vozac@primjer.hr', 'rider@example.com')}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg py-2.5 pl-10 pr-4 text-sm text-zinc-100 font-medium focus:border-zinc-600 focus:outline-none transition-colors placeholder:text-zinc-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  {tr('Lozinka', 'Password')}
                </label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg py-2.5 pl-10 pr-4 text-sm text-zinc-100 font-medium focus:border-zinc-600 focus:outline-none transition-colors placeholder:text-zinc-600"
                  />
                </div>
              </div>

              {errorMsg && (
                <div className="bg-rose-500/10 border border-rose-500/25 text-rose-400 text-xs font-semibold p-3 rounded-lg flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p>{errorMsg}</p>
                </div>
              )}

              {successMsg && (
                <div className="bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-semibold p-3 rounded-lg flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <p>{successMsg}</p>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-volt-400 hover:bg-volt-300 text-zinc-950 font-semibold text-sm py-2.5 rounded-lg transition-colors flex justify-center items-center gap-2 mt-1 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <>
                    <span>{isLogin ? tr('Prijavi se', 'Sign In') : tr('Registriraj se', 'Sign Up')}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-4 text-center space-y-3">
              <button
                type="button"
                onClick={() => {
                  setIsLogin(!isLogin);
                  setErrorMsg('');
                  setSuccessMsg('');
                }}
                className="text-xs font-medium text-zinc-400 hover:text-zinc-200 transition-colors block w-full"
              >
                {isLogin
                  ? tr('Nemaš račun? Kreiraj ga ovdje.', "Don't have an account? Create one here.")
                  : tr('Već imaš račun? Prijavi se ovdje.', 'Already have an account? Sign in here.')}
              </button>

              {onGuestLogin && (
                <button
                  type="button"
                  onClick={() => {
                    setShowAuthModal(false);
                    onGuestLogin();
                  }}
                  className="text-xs font-medium text-zinc-300 hover:text-zinc-100 bg-zinc-950 hover:bg-zinc-850 border border-zinc-800 hover:border-zinc-700 rounded-lg py-2 px-4 w-full transition-colors"
                >
                  {tr('Nastavi odmah kao Gost', 'Continue Immediately as Guest')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
