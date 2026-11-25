import React, { useEffect, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  Map as GoogleMap,
  Marker,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  LocateFixed,
  Navigation,
  RefreshCw,
  Route,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  GeocodedPlace,
  SmogAwareRouteOption,
  SmogAwareRoutePlan,
  VisibilityConditions,
} from '../types/domain';
import {
  fetchSmogAwareRoutes,
  RouteEndpointInput,
  searchPlaces,
} from '../services/navigationService';
import { fetchVisibilityConditions } from '../services/environmentalService';
import { VisibilityWarningCard } from './VisibilityWarningCard';
import { categorizeAqi, formatReadingTimestamp } from '../utils/aqiCalculator';
import {
  requestCurrentLocationRouteOrigin,
  resolveRouteEndpoint,
  RouteGpsCoordinates,
} from '../utils/navigationRouteOrigin';
import { LeafletRouteMapView } from './LeafletRouteMapView';

interface SmogAwareNavigationViewProps {
  mapsApiKey: string;
  mapsMapId: string;
  userCoords: { lat: number; lng: number };
  userCity: string;
  onRequestGpsCoords: () => Promise<RouteGpsCoordinates>;
}

const CORRIDOR_PRESETS = [
  {
    label: 'Connaught Place → Noida Sector 62',
    origin: { lat: 28.6315, lng: 77.2167, label: 'Connaught Place, New Delhi' },
    destination: { lat: 28.6279, lng: 77.3649, label: 'Sector 62, Noida' },
  },
  {
    label: 'Gurugram Cyber City → AIIMS Delhi',
    origin: { lat: 28.495, lng: 77.0895, label: 'Cyber City, Gurugram' },
    destination: { lat: 28.5672, lng: 77.21, label: 'AIIMS, New Delhi' },
  },
  {
    label: 'Ghaziabad → Anand Vihar',
    origin: { lat: 28.6692, lng: 77.4538, label: 'Ghaziabad, Uttar Pradesh' },
    destination: { lat: 28.6469, lng: 77.316, label: 'Anand Vihar, Delhi' },
  },
  {
    label: 'BKC → Marine Drive Mumbai',
    origin: { lat: 19.0657, lng: 72.8687, label: 'BKC, Mumbai' },
    destination: { lat: 18.9432, lng: 72.823, label: 'Marine Drive, Mumbai' },
  },
  {
    label: 'Whitefield → Indiranagar Bengaluru',
    origin: { lat: 12.9698, lng: 77.7499, label: 'Whitefield, Bengaluru' },
    destination: { lat: 12.9784, lng: 77.6408, label: 'Indiranagar, Bengaluru' },
  },
  {
    label: 'Salt Lake → Park Street Kolkata',
    origin: { lat: 22.5867, lng: 88.4178, label: 'Salt Lake Sector V, Kolkata' },
    destination: { lat: 22.5513, lng: 88.3524, label: 'Park Street, Kolkata' },
  },
  {
    label: 'HITEC City → Charminar Hyderabad',
    origin: { lat: 17.4435, lng: 78.3772, label: 'HITEC City, Hyderabad' },
    destination: { lat: 17.3616, lng: 78.4747, label: 'Charminar, Hyderabad' },
  },
  {
    label: 'T. Nagar → Adyar Chennai',
    origin: { lat: 13.0418, lng: 80.2341, label: 'T. Nagar, Chennai' },
    destination: { lat: 13.0012, lng: 80.2565, label: 'Adyar, Chennai' },
  },
];

const RoutePolylinesLayer: React.FC<{
  plan: SmogAwareRoutePlan;
  selectedRouteId: string;
  onSelectRoute: (routeId: string) => void;
}> = ({ plan, selectedRouteId, onSelectRoute }) => {
  const map = useMap();

  useEffect(() => {
    if (!map) return;

    const gMaps = (
      window as unknown as {
        google?: {
          maps?: {
            Polyline: new (opts: {
              path: Array<{ lat: number; lng: number }>;
              geodesic?: boolean;
              strokeColor: string;
              strokeOpacity: number;
              strokeWeight: number;
              zIndex: number;
              map: unknown;
            }) => {
              setMap: (m: unknown) => void;
              addListener: (event: string, fn: () => void) => void;
            };
            LatLngBounds: new () => {
              extend: (pt: { lat: number; lng: number }) => void;
            };
          };
        };
      }
    ).google?.maps;

    if (!gMaps?.Polyline) return;

    const polylines: Array<{ setMap: (m: unknown) => void }> = [];
    const bounds = new gMaps.LatLngBounds();

    // Draw unselected routes first, selected route on top
    const ordered = [...plan.routes].sort((a, b) =>
      a.routeId === selectedRouteId ? 1 : b.routeId === selectedRouteId ? -1 : 0
    );

    for (const route of ordered) {
      if (route.path.length === 0) continue;
      for (const pt of route.path) {
        bounds.extend(pt);
      }

      const isSelected = route.routeId === selectedRouteId;
      const isRecommended = route.routeId === plan.recommendedRouteId;
      const strokeColor = isSelected
        ? isRecommended
          ? '#66836B'
          : '#642D3D'
        : '#85877F';

      const line = new gMaps.Polyline({
        path: route.path,
        geodesic: true,
        strokeColor,
        strokeOpacity: isSelected ? 0.92 : 0.45,
        strokeWeight: isSelected ? 6 : 4,
        zIndex: isSelected ? 20 : 10,
        map,
      });
      line.addListener('click', () => onSelectRoute(route.routeId));
      polylines.push(line);
    }

    bounds.extend({ lat: plan.origin.latitude, lng: plan.origin.longitude });
    bounds.extend({ lat: plan.destination.latitude, lng: plan.destination.longitude });
    try {
      (map as unknown as { fitBounds: (b: unknown, pad?: number) => void }).fitBounds(bounds, 48);
    } catch {
      // Ignore map bounds error during quick unmount
    }

    return () => {
      for (const line of polylines) {
        line.setMap(null);
      }
    };
  }, [map, plan, selectedRouteId, onSelectRoute]);

  return null;
};

export const SmogAwareNavigationView: React.FC<SmogAwareNavigationViewProps> = ({
  mapsApiKey,
  mapsMapId,
  userCoords,
  userCity,
  onRequestGpsCoords,
}) => {
  const hasMapId = Boolean(mapsMapId && mapsMapId.trim());
  const [originText, setOriginText] = useState(`${userCity} (Current Coordinates)`);
  const [originSelection, setOriginSelection] = useState<RouteEndpointInput | null>({
    lat: userCoords.lat,
    lng: userCoords.lng,
    label: userCity,
  });
  const [originSuggestions, setOriginSuggestions] = useState<GeocodedPlace[]>([]);

  const [destText, setDestText] = useState('');
  const [destSelection, setDestSelection] = useState<RouteEndpointInput | null>(null);
  const [destSuggestions, setDestSuggestions] = useState<GeocodedPlace[]>([]);

  const [travelMode, setTravelMode] = useState<'DRIVE' | 'TWO_WHEELER' | 'BICYCLE' | 'WALK'>('DRIVE');
  const [searchingPlace, setSearchingPlace] = useState<'origin' | 'dest' | null>(null);

  const [loadingPlan, setLoadingPlan] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [routePlan, setRoutePlan] = useState<SmogAwareRoutePlan | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string>('');

  const [routeVisibility, setRouteVisibility] = useState<VisibilityConditions | null>(null);
  const [visLoading, setVisLoading] = useState(false);
  const [visError, setVisError] = useState<string | null>(null);
  const [gpsLocating, setGpsLocating] = useState(false);

  const handleUseCurrentLocation = async () => {
    setGpsLocating(true);
    setPlanError(null);
    try {
      await requestCurrentLocationRouteOrigin(
        onRequestGpsCoords,
        (gpsOrigin) => {
          setOriginSelection(gpsOrigin);
          setOriginText('Current GPS Location');
          setOriginSuggestions([]);
        },
        (err) => {
          setPlanError(
            err instanceof Error
              ? `Could not obtain GPS location: ${err.message}`
              : 'Could not obtain GPS location.'
          );
        }
      );
    } finally {
      setGpsLocating(false);
    }
  };

  const handleLookupPlaces = async (which: 'origin' | 'dest', text: string) => {
    if (text.trim().length < 2) return;
    setSearchingPlace(which);
    try {
      const results = await searchPlaces(text);
      if (which === 'origin') setOriginSuggestions(results);
      else setDestSuggestions(results);
    } catch {
      // Keep direct submit fallback functional even if autocomplete suggestion fails
    } finally {
      setSearchingPlace(null);
    }
  };

  const loadVisibilityForCorridor = async (lat: number, lng: number, label: string) => {
    setVisLoading(true);
    setVisError(null);
    try {
      const vis = await fetchVisibilityConditions(lat, lng, label);
      setRouteVisibility(vis);
    } catch (err) {
      setRouteVisibility(null);
      setVisError(
        err instanceof Error ? err.message : 'Visibility conditions unavailable for corridor.'
      );
    } finally {
      setVisLoading(false);
    }
  };

  const executeRoutePlan = async (
    originInput: RouteEndpointInput,
    destInput: RouteEndpointInput,
    mode = travelMode
  ) => {
    setLoadingPlan(true);
    setPlanError(null);
    try {
      const plan = await fetchSmogAwareRoutes({
        origin: originInput,
        destination: destInput,
        travelMode: mode,
      });
      setRoutePlan(plan);
      setSelectedRouteId(plan.recommendedRouteId || plan.routes[0]?.routeId || '');

      const midLat = (plan.origin.latitude + plan.destination.latitude) / 2;
      const midLng = (plan.origin.longitude + plan.destination.longitude) / 2;
      void loadVisibilityForCorridor(
        midLat,
        midLng,
        `${plan.origin.label.split(',')[0]} – ${plan.destination.label.split(',')[0]} Corridor`
      );
    } catch (err) {
      setRoutePlan(null);
      setPlanError(
        err instanceof Error
          ? err.message
          : 'Unable to compute smog-aware routes right now.'
      );
    } finally {
      setLoadingPlan(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedOrigin = resolveRouteEndpoint(originSelection, originText);
    const resolvedDest = resolveRouteEndpoint(destSelection, destText);

    if (!resolvedOrigin.lat && !resolvedOrigin.query) {
      setPlanError('Please enter or select a starting location.');
      return;
    }
    if (!resolvedDest.lat && !resolvedDest.query) {
      setPlanError('Please enter or select a destination.');
      return;
    }
    void executeRoutePlan(resolvedOrigin, resolvedDest, travelMode);
  };

  const selectedRoute: SmogAwareRouteOption | undefined = routePlan?.routes.find(
    (r) => r.routeId === selectedRouteId
  );

  return (
    <div className="space-y-6">
      {/* Route Planner Controls */}
      <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-5 md:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Navigation className="w-5 h-5 text-[#642D3D] shrink-0" />
            <div>
              <h2 className="text-lg font-semibold text-[#302F2C]">Smog-Aware Navigation</h2>
              <p className="text-xs text-[#85877F]">
                Compare candidate routes across sampled corridor AQI, PM2.5, distance, duration &amp; fog visibility
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CORRIDOR_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setOriginText(preset.origin.label);
                  setOriginSelection(preset.origin);
                  setDestText(preset.destination.label);
                  setDestSelection(preset.destination);
                  setOriginSuggestions([]);
                  setDestSuggestions([]);
                  void executeRoutePlan(preset.origin, preset.destination, travelMode);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#F1E8D8] border border-[#DED7CA] text-xs font-medium text-[#302F2C] hover:border-[#642D3D] transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          {/* Origin Input */}
          <div className="lg:col-span-4 relative">
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-[#302F2C]" htmlFor="nav-origin">
                Origin
              </label>
              <button
                type="button"
                onClick={() => void handleUseCurrentLocation()}
                disabled={gpsLocating}
                className="text-[11px] font-medium text-[#642D3D] hover:underline inline-flex items-center gap-1 disabled:opacity-50"
              >
                <LocateFixed className={`w-3 h-3 ${gpsLocating ? 'animate-spin' : ''}`} />
                <span>{gpsLocating ? 'Locating...' : 'Use My Location'}</span>
              </button>
            </div>
            <div className="flex gap-1.5">
              <input
                id="nav-origin"
                type="text"
                value={originText}
                onChange={(e) => {
                  setOriginText(e.target.value);
                  setOriginSelection(null);
                }}
                placeholder="Search starting area (e.g., Connaught Place)"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/65 border border-[#DED7CA] text-sm text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
              />
              <button
                type="button"
                onClick={() => void handleLookupPlaces('origin', originText)}
                disabled={searchingPlace === 'origin'}
                aria-label="Search origin suggestions"
                className="px-3 rounded-lg border border-[#DED7CA] bg-[#F1E8D8] text-[#302F2C] hover:border-[#642D3D]"
              >
                <Search className="w-4 h-4" />
              </button>
            </div>
            {originSuggestions.length > 0 && (
              <ul className="absolute z-30 left-0 right-0 mt-1 bg-[#FAF7F0] border border-[#DED7CA] rounded-xl shadow-lg divide-y divide-[#DED7CA] max-h-48 overflow-y-auto">
                {originSuggestions.map((place, idx) => (
                  <li key={`${place.label}_${idx}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setOriginText(place.label);
                        setOriginSelection({
                          lat: place.latitude,
                          lng: place.longitude,
                          label: place.label,
                        });
                        setOriginSuggestions([]);
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs text-[#302F2C] hover:bg-[#F1E8D8]"
                    >
                      {place.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Destination Input */}
          <div className="lg:col-span-4 relative">
            <label className="block text-xs font-medium text-[#302F2C] mb-1" htmlFor="nav-dest">
              Destination
            </label>
            <div className="flex gap-1.5">
              <input
                id="nav-dest"
                type="text"
                value={destText}
                onChange={(e) => {
                  setDestText(e.target.value);
                  setDestSelection(null);
                }}
                placeholder="Search destination (e.g., Noida Sector 62)"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/65 border border-[#DED7CA] text-sm text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
              />
              <button
                type="button"
                onClick={() => void handleLookupPlaces('dest', destText)}
                disabled={searchingPlace === 'dest'}
                aria-label="Search destination suggestions"
                className="px-3 rounded-lg border border-[#DED7CA] bg-[#F1E8D8] text-[#302F2C] hover:border-[#642D3D]"
              >
                <Search className="w-4 h-4" />
              </button>
            </div>
            {destSuggestions.length > 0 && (
              <ul className="absolute z-30 left-0 right-0 mt-1 bg-[#FAF7F0] border border-[#DED7CA] rounded-xl shadow-lg divide-y divide-[#DED7CA] max-h-48 overflow-y-auto">
                {destSuggestions.map((place, idx) => (
                  <li key={`${place.label}_${idx}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setDestText(place.label);
                        setDestSelection({
                          lat: place.latitude,
                          lng: place.longitude,
                          label: place.label,
                        });
                        setDestSuggestions([]);
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs text-[#302F2C] hover:bg-[#F1E8D8]"
                    >
                      {place.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Travel Mode */}
          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-[#302F2C] mb-1" htmlFor="nav-mode">
              Mode
            </label>
            <select
              id="nav-mode"
              value={travelMode}
              onChange={(e) =>
                setTravelMode(e.target.value as 'DRIVE' | 'TWO_WHEELER' | 'BICYCLE' | 'WALK')
              }
              className="w-full px-3 py-2.5 rounded-lg bg-[#F1E8D8]/65 border border-[#DED7CA] text-sm text-[#302F2C]"
            >
              <option value="DRIVE">Car / Drive</option>
              <option value="TWO_WHEELER">Two-Wheeler</option>
              <option value="BICYCLE">Bicycle</option>
              <option value="WALK">Walking</option>
            </select>
          </div>

          {/* Compare Button */}
          <div className="lg:col-span-2">
            <button
              type="submit"
              disabled={loadingPlan}
              className="w-full px-4 py-2.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-sm font-medium hover:bg-[#522432] transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {loadingPlan ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Route className="w-4 h-4" />
              )}
              <span>{loadingPlan ? 'Evaluating...' : 'Compare Routes'}</span>
            </button>
          </div>
        </form>

        {planError && (
          <div className="p-4 rounded-xl bg-[#B63838]/10 border border-[#B63838]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs font-medium text-[#B63838]">{planError}</p>
            <button
              type="button"
              onClick={handleSubmit}
              className="px-3.5 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] self-start sm:self-auto"
            >
              Retry
            </button>
          </div>
        )}
      </section>

      {/* Results View */}
      {!routePlan && !loadingPlan ? (
        <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-8 text-center space-y-2">
          <Route className="w-8 h-8 text-[#642D3D] mx-auto" />
          <h3 className="text-base font-semibold text-[#302F2C]">
            Evaluate Lower-Exposure Travel Corridors
          </h3>
          <p className="text-sm text-[#85877F] max-w-xl mx-auto">
            Enter an origin and destination across India (or choose a quick corridor above). VayuSetu samples air quality along candidate routes and compares estimated exposure alongside travel duration.
          </p>
        </section>
      ) : loadingPlan && !routePlan ? (
        <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-10 text-center text-sm text-[#85877F]">
          Fetching candidate routes and sampling corridor air quality sensors...
        </section>
      ) : (
        routePlan && (
          <>
            {/* Comparison Reasoning & Honesty Caveat */}
            <section className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-5 md:p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-[#85877F]">
                  <span className="font-semibold text-[#302F2C]">
                    {routePlan.origin.label.split(',')[0]}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#642D3D]" />
                  <span className="font-semibold text-[#302F2C]">
                    {routePlan.destination.label.split(',')[0]}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Route Provider: {routePlan.routeProvider}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    AQI Sources: {routePlan.aqiProviders.join(', ') || 'Unavailable'}
                  </span>
                </div>
                <span className="text-xs text-[#85877F]">
                  Evaluated {formatReadingTimestamp(routePlan.generatedAt)}
                </span>
              </div>

              <div className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#66836B] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm text-[#302F2C] leading-relaxed">
                    {routePlan.comparisonReason}
                  </p>
                  <p className="text-xs text-[#642D3D] font-medium">
                    Method: {routePlan.exposureMethodLabel} · Scales:{' '}
                    {routePlan.scalesConsistent ? 'Consistent across corridor' : 'Heterogeneous (PM2.5 physical proxy used)'}
                  </p>
                </div>
              </div>

              {routePlan.scaleNotice && (
                <div className="rounded-xl bg-[#F1E8D8] border border-[#C18B4A]/40 px-3.5 py-2.5 flex items-start gap-2 text-xs text-[#302F2C]">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#C18B4A] shrink-0 mt-0.5" />
                  <span>{routePlan.scaleNotice}</span>
                </div>
              )}

              <div className="flex items-start gap-2 text-xs text-[#85877F] pt-2 border-t border-[#DED7CA]">
                <AlertTriangle className="w-3.5 h-3.5 text-[#C18B4A] shrink-0 mt-0.5" />
                <span>{routePlan.safetyNote}</span>
              </div>
            </section>

            {/* Map + Side-by-Side Route Options */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Interactive Map Canvas (Leaflet OSM fallback if Google Maps API key missing) */}
              <section className="lg:col-span-7 bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl overflow-hidden">
                {!mapsApiKey ? (
                  <div className="relative h-[460px] w-full">
                    <LeafletRouteMapView
                      plan={routePlan}
                      selectedRouteId={selectedRouteId}
                      onSelectRoute={setSelectedRouteId}
                    />
                  </div>
                ) : (
                  <div className="relative h-[460px] w-full">
                    <APIProvider apiKey={mapsApiKey}>
                      <GoogleMap
                        defaultCenter={{
                          lat: routePlan.origin.latitude,
                          lng: routePlan.origin.longitude,
                        }}
                        defaultZoom={11}
                        mapId={hasMapId ? mapsMapId : undefined}
                        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                        gestureHandling="greedy"
                        className="w-full h-full"
                      >
                        <RoutePolylinesLayer
                          plan={routePlan}
                          selectedRouteId={selectedRouteId}
                          onSelectRoute={setSelectedRouteId}
                        />

                        {hasMapId ? (
                          <>
                            <AdvancedMarker
                              position={{
                                lat: routePlan.origin.latitude,
                                lng: routePlan.origin.longitude,
                              }}
                              title={`Origin: ${routePlan.origin.label}`}
                            >
                              <div className="px-2 py-0.5 rounded bg-[#302F2C] text-[#FAF7F0] text-[10px] font-semibold shadow">
                                Start
                              </div>
                            </AdvancedMarker>
                            <AdvancedMarker
                              position={{
                                lat: routePlan.destination.latitude,
                                lng: routePlan.destination.longitude,
                              }}
                              title={`Destination: ${routePlan.destination.label}`}
                            >
                              <div className="px-2 py-0.5 rounded bg-[#642D3D] text-[#FAF7F0] text-[10px] font-semibold shadow">
                                End
                              </div>
                            </AdvancedMarker>
                            {selectedRoute?.sampledWaypoints.map((wp, idx) => {
                              const cat = categorizeAqi(wp.aqi, wp.aqiIndexCode || selectedRoute.aqiIndexCode);
                              return (
                                <AdvancedMarker
                                  key={`wp_${idx}`}
                                  position={{ lat: wp.latitude, lng: wp.longitude }}
                                  title={`Km ${wp.distanceKmFromStart}: AQI ${wp.aqi ?? 'N/A'} (${wp.aqiDisplayName || 'N/A'}) · PM2.5 ${wp.pm25 ?? 'N/A'} µg/m³`}
                                >
                                  <div
                                    className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold text-[#FAF7F0] border border-[#FAF7F0] shadow"
                                    style={{ backgroundColor: cat.markerBg }}
                                  >
                                    {wp.aqi ?? '--'}
                                  </div>
                                </AdvancedMarker>
                              );
                            })}
                          </>
                        ) : (
                          <>
                            <Marker
                              position={{
                                lat: routePlan.origin.latitude,
                                lng: routePlan.origin.longitude,
                              }}
                              label={{ text: 'A', color: '#FAF7F0', fontWeight: '700' }}
                              title={`Origin: ${routePlan.origin.label}`}
                            />
                            <Marker
                              position={{
                                lat: routePlan.destination.latitude,
                                lng: routePlan.destination.longitude,
                              }}
                              label={{ text: 'B', color: '#FAF7F0', fontWeight: '700' }}
                              title={`Destination: ${routePlan.destination.label}`}
                            />
                          </>
                        )}
                      </GoogleMap>
                    </APIProvider>
                  </div>
                )}

                <div className="px-4 py-3 border-t border-[#DED7CA] flex flex-wrap items-center justify-between gap-3 text-xs text-[#85877F]">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-1 rounded bg-[#66836B]" />
                      Lower Relative Exposure Route
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-1 rounded bg-[#642D3D]" />
                      Selected Alternative
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-1 rounded bg-[#85877F]" />
                      Unselected Corridor
                    </span>
                  </div>
                  <span>Click any route polyline to inspect waypoints</span>
                </div>
              </section>

              {/* Route Comparison List */}
              <div className="lg:col-span-5 space-y-4">
                {routePlan.routes.map((route) => {
                  const isSelected = route.routeId === selectedRouteId;
                  const isRecommended = route.routeId === routePlan.recommendedRouteId;
                  const isFastest = route.routeId === routePlan.fastestRouteId;

                  return (
                    <button
                      key={route.routeId}
                      type="button"
                      onClick={() => setSelectedRouteId(route.routeId)}
                      className={`w-full text-left bg-[#FAF7F0] border rounded-2xl p-5 transition-colors space-y-3 ${
                        isSelected
                          ? 'border-[#642D3D] ring-1 ring-[#642D3D]'
                          : 'border-[#DED7CA] hover:border-[#642D3D]/50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
                            {isRecommended && (
                              <span className="text-[#66836B] font-semibold">
                                Recommended · Lower Relative Exposure
                              </span>
                            )}
                            {isFastest && (
                              <span className="text-[#642D3D]">Fastest Route</span>
                            )}
                          </div>
                          <h3 className="text-sm font-semibold text-[#302F2C] mt-0.5">
                            {route.description || route.label}
                          </h3>
                        </div>
                        <span
                          className={`text-xs font-semibold shrink-0 ${
                            route.exposureLevel === 'Lower Relative Exposure'
                              ? 'text-[#66836B]'
                              : route.exposureLevel === 'Severe Exposure'
                                ? 'text-[#B63838]'
                                : 'text-[#C18B4A]'
                          }`}
                        >
                          {route.exposureLevel}
                        </span>
                      </div>

                      {/* Strict Separation of Distance, Time & Exposure */}
                      <div className="grid grid-cols-3 gap-3 py-2.5 border-y border-[#DED7CA] tabular-nums">
                        <div>
                          <span className="text-[11px] text-[#85877F] block">Distance</span>
                          <span className="text-sm font-mono font-semibold text-[#302F2C]">
                            {route.distanceKm} km
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[#85877F] flex items-center gap-1">
                            <Clock className="w-3 h-3" /> Travel Time
                          </span>
                          <span className="text-sm font-mono font-semibold text-[#302F2C]">
                            {route.durationText}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[#85877F] block">
                            Exposure Proxy
                          </span>
                          <span className="text-sm font-mono font-semibold text-[#642D3D]">
                            {route.exposureScore !== null
                              ? `${route.exposureScore} ${route.exposureScoreUnit}`
                              : route.averageAqi !== null
                                ? `${route.averageAqi} AQI`
                                : 'Unavailable'}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#85877F] tabular-nums">
                        <span>
                          Avg AQI:{' '}
                          <strong className="font-mono text-[#302F2C]">
                            {route.averageAqi !== null
                              ? `${route.averageAqi} (${route.aqiDisplayName})`
                              : route.aqiScaleCompatible
                                ? 'Unavailable'
                                : 'Mixed Scales'}
                          </strong>
                        </span>
                        <span>
                          Peak Sample:{' '}
                          <strong className="font-mono text-[#302F2C]">
                            {route.peakAqi !== null
                              ? `${route.peakAqi} (${route.aqiScaleCompatible ? route.aqiDisplayName : 'per-point scale'})`
                              : '--'}
                          </strong>
                        </span>
                        <span>
                          Avg PM2.5:{' '}
                          <strong className="font-mono text-[#302F2C]">
                            {route.averagePm25 !== null ? `${route.averagePm25} µg/m³` : '--'}
                          </strong>
                        </span>
                      </div>

                      <p
                        className={`text-xs leading-relaxed ${
                          route.coverage.sparseOrOutdated || !route.aqiScaleCompatible
                            ? 'text-[#C18B4A]'
                            : 'text-[#85877F]'
                        }`}
                      >
                        {route.coverage.limitationNote} ({route.coverage.samplingStrategy})
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Visibility Warning for Selected Corridor */}
            <VisibilityWarningCard
              visibility={routeVisibility}
              loading={visLoading}
              error={visError}
              onRetry={() => {
                const midLat = (routePlan.origin.latitude + routePlan.destination.latitude) / 2;
                const midLng = (routePlan.origin.longitude + routePlan.destination.longitude) / 2;
                void loadVisibilityForCorridor(
                  midLat,
                  midLng,
                  `${routePlan.origin.label.split(',')[0]} – ${routePlan.destination.label.split(',')[0]} Corridor`
                );
              }}
              compact
            />
          </>
        )
      )}
    </div>
  );
};
