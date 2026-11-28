import React, { useState } from 'react';
import { ArrowRight, MapPin, ShieldCheck, Wind } from 'lucide-react';

interface LandingPageProps {
  onNavigateAuth: (mode: 'login' | 'signup') => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({ onNavigateAuth }) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [sensorImgFailed, setSensorImgFailed] = useState(false);
  const [avenueImgFailed, setAvenueImgFailed] = useState(false);

  return (
    <div className="min-h-screen bg-[#F1E8D8] text-[#302F2C]">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-[#F1E8D8]/95 backdrop-blur-sm border-b border-[#DED7CA]">
        <div className="max-w-[1200px] mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-[#302F2C] whitespace-nowrap shrink-0"
          >
            <svg
              width="26"
              height="26"
              viewBox="0 0 28 28"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect width="28" height="28" rx="7" fill="#642D3D" />
              <path
                d="M7 16.5C9.5 13 12 13 14 15.5C16 18 18.5 18 21 14"
                stroke="#F1E8D8"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M7 11.5C9.5 8.5 12 8.5 14 10.5C16 12.5 18.5 12.5 21 9.5"
                stroke="#A3B1A0"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
            <span>VayuSetu</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#85877F]">
            <a href="#mission" className="hover:text-[#302F2C] transition-colors whitespace-nowrap shrink-0">
              Mission
            </a>
            <a href="#features" className="hover:text-[#302F2C] transition-colors whitespace-nowrap shrink-0">
              Capabilities
            </a>
            <a href="#how-it-works" className="hover:text-[#302F2C] transition-colors whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#coverage" className="hover:text-[#302F2C] transition-colors whitespace-nowrap shrink-0">
              Regional Coverage
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateAuth('signup')}
              className="px-4 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-sm font-medium hover:bg-[#522432] transition-colors whitespace-nowrap shrink-0"
            >
              Get Started
            </button>
          </div>
        </div>
      </header>

      {/* Hero Split Section */}
      <main id="top">
        <section className="max-w-[1200px] mx-auto px-6 pt-12 pb-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between py-2">
              <div>
                <p className="text-xs font-medium text-[#642D3D] mb-4">
                  India-Wide Air Intelligence · 28 States &amp; 8 Union Territories
                </p>
                <h1
                  className="text-[clamp(2.25rem,4vw,3.5rem)] font-semibold tracking-tight leading-[1.08] text-[#302F2C] mb-5"
                  style={{ textWrap: 'balance' }}
                >
                  Clear air intelligence and trusted family coordination across India.
                </h1>
                <p className="text-base text-[#85877F] leading-relaxed max-w-[54ch] mb-8">
                  VayuSetu pairs real-time air quality measurements and nationwide pollution heatmaps
                  with strictly permission-based family safety groups—so households can monitor
                  hazardous particulate pockets and coordinate safely across all Indian states and districts.
                </p>

                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => onNavigateAuth('signup')}
                    className="px-6 py-3 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-sm font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                  >
                    <span>Create Safety Account</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateAuth('login')}
                    className="px-6 py-3 rounded-lg bg-[#FAF7F0] border border-[#DED7CA] text-[#302F2C] text-sm font-medium hover:border-[#642D3D]/40 transition-colors whitespace-nowrap shrink-0"
                  >
                    Log In
                  </button>
                </div>
              </div>

              <div className="pt-8 mt-8 border-t border-[#DED7CA] flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#85877F]">
                <span>Consent-based location sharing (off by default)</span>
                <span aria-hidden="true">·</span>
                <span>Google Maps &amp; CAMS Air Quality Telemetry</span>
                <span aria-hidden="true">·</span>
                <span>Phase 1 Foundation</span>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[340px] rounded-2xl overflow-hidden border border-[#DED7CA] bg-[#FAF7F0]">
                {!heroImgFailed ? (
                  <img
                    src="/src/assets/images/hero_delhi_smog_horizon_1794950389131.jpg"
                    alt="Atmospheric landscape overlooking morning haze across India"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full min-h-[340px] bg-gradient-to-br from-[#FAF7F0] to-[#A3B1A0]/30 flex flex-col items-center justify-center p-8 text-center">
                    <Wind className="w-10 h-10 text-[#642D3D] mb-3" />
                    <p className="text-sm font-medium text-[#302F2C]">
                      India-Wide Air Quality Telemetry &amp; Family Protection
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 4-Column Structural Metrics Strip */}
          <div className="mt-10 grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-xl p-5">
              <p className="text-xs text-[#85877F] mb-1">Air Pollutants Tracked</p>
              <p className="text-2xl font-semibold text-[#302F2C] tabular-nums">6 Species</p>
              <p className="text-xs text-[#85877F] mt-1">PM2.5, PM10, NO2, SO2, CO, O3</p>
            </div>
            <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-xl p-5">
              <p className="text-xs text-[#85877F] mb-1">Coordinate Telemetry</p>
              <p className="text-2xl font-semibold text-[#302F2C]">Live AQI</p>
              <p className="text-xs text-[#85877F] mt-1">Google AQ &amp; Open-Meteo CAMS</p>
            </div>
            <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-xl p-5">
              <p className="text-xs text-[#85877F] mb-1">Location Privacy Default</p>
              <p className="text-2xl font-semibold text-[#66836B] tabular-nums">Off by Default</p>
              <p className="text-xs text-[#85877F] mt-1">Explicit group-by-group consent</p>
            </div>
            <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-xl p-5">
              <p className="text-xs text-[#85877F] mb-1">Alert Threshold Engine</p>
              <p className="text-2xl font-semibold text-[#642D3D] tabular-nums">Custom AQI</p>
              <p className="text-xs text-[#85877F] mt-1">Severe smog &amp; hotspot notices</p>
            </div>
          </div>
        </section>

        {/* Environmental Safety Mission */}
        <section id="mission" className="max-w-[1200px] mx-auto px-6 py-16 border-t border-[#DED7CA]">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-5">
              <p className="text-xs font-medium text-[#642D3D] mb-2">Environmental Safety Mission</p>
              <h2
                className="text-3xl font-semibold tracking-tight text-[#302F2C]"
                style={{ textWrap: 'balance' }}
              >
                Built for severe winter inversions across the Indo-Gangetic Plain.
              </h2>
            </div>
            <div className="lg:col-span-7 space-y-4 text-base text-[#85877F] leading-relaxed">
              <p>
                Across Indian cities and rural districts alike, seasonal weather shifts, vehicular emissions,
                industrial concentration, and biomass burning trap dense particulate matter (PM2.5 and PM10)
                affecting millions of families.
              </p>
              <p>
                VayuSetu brings verified station data, live air quality heatmaps, and private
                family groups together in one calm interface—never fabricating missing readings,
                never broadcasting private coordinates publicly, and equipping households with
                clear safety actions before stepping outside.
              </p>
            </div>
          </div>
        </section>

        {/* Core Capabilities Asymmetric Showcase */}
        <section id="features" className="max-w-[1200px] mx-auto px-6 py-16 border-t border-[#DED7CA]">
          <div className="mb-10">
            <p className="text-xs font-medium text-[#642D3D] mb-2">Core Platform Capabilities</p>
            <h2 className="text-3xl font-semibold tracking-tight text-[#302F2C]">
              Environmental clarity paired with private community reach
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <article className="lg:col-span-7 bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl overflow-hidden flex flex-col">
              <div className="aspect-[4/3] w-full overflow-hidden border-b border-[#DED7CA]">
                {!sensorImgFailed ? (
                  <img
                    src="/src/assets/images/feature_air_sensor_map_1794950389937.jpg"
                    alt="Portable air quality monitor alongside regional route map"
                    referrerPolicy="no-referrer"
                    onError={() => setSensorImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-[#A3B1A0]/20 flex items-center justify-center">
                    <MapPin className="w-8 h-8 text-[#642D3D]" />
                  </div>
                )}
              </div>
              <div className="p-7 flex-1 flex flex-col justify-between">
                <div>
                  <p className="text-xs text-[#85877F] mb-2">
                    Interactive Community Map · CPCB &amp; Universal AQI Layers
                  </p>
                  <h3 className="text-xl font-semibold text-[#302F2C] mb-2">
                    Geographic Smog Heatmaps &amp; Point Inspection
                  </h3>
                  <p className="text-sm text-[#85877F] leading-relaxed">
                    Inspect live air quality at any coordinate across India, overlay
                    regional CPCB and Universal AQI heatmap tiles, and view family members who
                    have explicitly enabled location sharing.
                  </p>
                </div>
              </div>
            </article>

            <div className="lg:col-span-5 flex flex-col gap-6">
              <article className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl overflow-hidden flex-1 flex flex-col">
                <div className="aspect-[4/3] w-full overflow-hidden border-b border-[#DED7CA]">
                  {!avenueImgFailed ? (
                    <img
                      src="/src/assets/images/feature_winter_avenue_1794950390459.jpg"
                      alt="Morning avenue with seasonal atmospheric haze"
                      referrerPolicy="no-referrer"
                      onError={() => setAvenueImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-[#A3B1A0]/20 flex items-center justify-center">
                      <ShieldCheck className="w-8 h-8 text-[#642D3D]" />
                    </div>
                  )}
                </div>
                <div className="p-6">
                  <p className="text-xs text-[#85877F] mb-2">
                    Private Circles · Invitation-Code Access
                  </p>
                  <h3 className="text-lg font-semibold text-[#302F2C] mb-2">
                    Consent-First Family &amp; Neighborhood Groups
                  </h3>
                  <p className="text-sm text-[#85877F] leading-relaxed">
                    Create closed groups for parents, children, or local residents. Location
                    sharing stays disabled until you opt in per group and can be revoked in one
                    tap.
                  </p>
                </div>
              </article>

              <article className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6">
                <p className="text-xs text-[#85877F] mb-2">
                  Transparent Telemetry · Zero Fabricated Readings
                </p>
                <h3 className="text-lg font-semibold text-[#302F2C] mb-2">
                  Pollutant Breakdown &amp; Threshold Alerts
                </h3>
                <p className="text-sm text-[#85877F] leading-relaxed">
                  Distinguishes measured station data, atmospheric estimates, and unavailable
                  parameters—while triggering alerts when AQI crosses your chosen threshold.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="max-w-[1200px] mx-auto px-6 py-16 border-t border-[#DED7CA]">
          <div className="mb-10">
            <p className="text-xs font-medium text-[#642D3D] mb-2">How It Works</p>
            <h2 className="text-3xl font-semibold tracking-tight text-[#302F2C]">
              Three steps to household readiness
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6">
              <p className="text-sm font-mono font-medium text-[#642D3D] mb-3">01.</p>
              <h3 className="text-lg font-semibold text-[#302F2C] mb-2">
                Set Your State, District &amp; Alert Threshold
              </h3>
              <p className="text-sm text-[#85877F] leading-relaxed">
                Register with Google or email, choose your state and district anywhere in India,
                and define the AQI level at which you want high-pollution warnings.
              </p>
            </div>
            <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6">
              <p className="text-sm font-mono font-medium text-[#642D3D] mb-3">02.</p>
              <h3 className="text-lg font-semibold text-[#302F2C] mb-2">
                Monitor Live Map &amp; Pollutant Details
              </h3>
              <p className="text-sm text-[#85877F] leading-relaxed">
                Inspect PM2.5, PM10, NO2, SO2, CO, and O3 concentrations alongside CPCB heatmap
                overlays and group-specific precautions for children and seniors.
              </p>
            </div>
            <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6">
              <p className="text-sm font-mono font-medium text-[#642D3D] mb-3">03.</p>
              <h3 className="text-lg font-semibold text-[#302F2C] mb-2">
                Connect Family &amp; Share with Consent
              </h3>
              <p className="text-sm text-[#85877F] leading-relaxed">
                Share a private invitation code with trusted relatives, enable location sharing
                only for chosen groups, and log local smog pockets for your circle.
              </p>
            </div>
          </div>
        </section>

        {/* Regional Coverage & Roadmap Notice */}
        <section id="coverage" className="max-w-[1200px] mx-auto px-6 py-16 border-t border-[#DED7CA]">
          <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-8 md:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div>
              <p className="text-xs font-medium text-[#66836B] mb-2">
                Pan-India Telemetry Coverage · 28 States &amp; 8 Union Territories
              </p>
              <h2 className="text-2xl font-semibold text-[#302F2C] mb-2">
                Ready to check current air conditions around your family?
              </h2>
              <p className="text-sm text-[#85877F] max-w-[58ch]">
                Supports continuous telemetry across Northern, Southern, Western, Eastern, and Central India,
                with coordinate-level air quality inspection everywhere in the country.
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onNavigateAuth('signup')}
                className="px-6 py-3 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-sm font-medium hover:bg-[#522432] transition-colors whitespace-nowrap shrink-0"
              >
                Open Dashboard
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#DED7CA] py-8">
        <div className="max-w-[1200px] mx-auto px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#85877F]">
          <p>VayuSetu · Environmental Monitoring &amp; Community Safety Platform (Phase 1)</p>
          <p>Protected by explicit location consent and zero-trust group authorization.</p>
        </div>
      </footer>
    </div>
  );
};
