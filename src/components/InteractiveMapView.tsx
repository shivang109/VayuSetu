import React, { useCallback, useEffect, useReducer, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  MapMouseEvent,
  Marker,
  useAdvancedMarkerRef,
  useMap,
} from '@vis.gl/react-google-maps';
import { Layers, LocateFixed, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  AirQualityReport,
  Community,
  MonitoringStation,
  UserLocation,
} from '../types/domain';
import { fetchCurrentAirQuality } from '../services/environmentalService';
import { authFetch } from '../services/apiClient';
import { categorizeAqi, formatReadingTimestamp } from '../utils/aqiCalculator';
import {
  aqiMapOverlayReducer,
  getRecentMeasuredStationReading,
  initialAqiMapOverlayState,
  MAX_LIVE_STATION_READING_AGE_MS,
} from '../utils/aqiMapFallback';
import { LeafletMapView } from './LeafletMapView';

type HeatmapLayerType = 'IND_CPCB' | 'UAQI_RED_GREEN' | 'US_AQI';

interface InteractiveMapViewProps {
  mapsApiKey: string;
  mapsMapId: string;
  userId: string;
  userName: string;
  userCoords: { lat: number; lng: number };
  ownLocation: UserLocation | null;
  memberLocations: UserLocation[];
  stations: MonitoringStation[];
  stationsMessage?: string;
  communities: Community[];
  consentedCommunityIds: Set<string>;
  onRequestGpsUpdate: () => Promise<void>;
  onDisableSharing: () => Promise<void>;
  onSelectReportForDetails: (report: AirQualityReport) => void;
}

const MapViewportSync: React.FC<{ coords: { lat: number; lng: number } }> = ({ coords }) => {
  const map = useMap();
  useEffect(() => {
    if (!map) return;
    map.panTo(coords);
  }, [map, coords.lat, coords.lng]);
  return null;
};

const HeatmapOverlayController: React.FC<{
  enabled: boolean;
  mapType: HeatmapLayerType;
  onUnavailable: () => void;
}> = ({ enabled, mapType, onUnavailable }) => {
  const map = useMap();

  useEffect(() => {
    if (!map) return;

    map.overlayMapTypes.clear();
    if (!enabled) return;

    const gMaps = (
      window as unknown as {
        google?: {
          maps?: {
            Size: new (width: number, height: number) => unknown;
          };
        };
      }
    ).google?.maps;

    if (!gMaps) return;

    let disposed = false;
    let failed = false;
    const activeRequests = new Map<HTMLElement, { controller: AbortController; objectUrl?: string }>();
    const failOverlay = () => {
      if (disposed || failed) return;
      failed = true;
      const requests = Array.from(activeRequests.values());
      activeRequests.clear();
      for (const entry of requests) {
        entry.controller.abort();
        if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
      }
      map.overlayMapTypes.clear();
      onUnavailable();
    };

    const authenticatedTileLayer = {
      tileSize: new gMaps.Size(256, 256),
      maxZoom: 16,
      minZoom: 0,
      name: 'Air Quality Heatmap',
      alt: 'VayuSetu Air Quality Heatmap Overlay',
      getTile: (coord: { x: number; y: number }, zoom: number, ownerDocument: Document) => {
        const container = ownerDocument.createElement('div');
        container.style.width = '256px';
        container.style.height = '256px';
        container.style.opacity = '0.55';
        container.style.pointerEvents = 'none';

        if (disposed || failed || zoom < 0 || zoom > 16) return container;
        const numTiles = 1 << zoom;
        if (coord.y < 0 || coord.y >= numTiles) return container;
        const x = ((coord.x % numTiles) + numTiles) % numTiles;

        const controller = new AbortController();
        const state: { controller: AbortController; objectUrl?: string } = { controller };
        activeRequests.set(container, state);

        void authFetch(`/api/aqi/tile/${mapType}/${zoom}/${x}/${coord.y}`, {
          signal: controller.signal,
        })
          .then(async (res) => {
            if (disposed || controller.signal.aborted) return;
            if (!res.ok) {
              failOverlay();
              return;
            }
            const blob = await res.blob();
            if (disposed || controller.signal.aborted) return;
            if (blob.size === 0) {
              failOverlay();
              return;
            }

            const objectUrl = URL.createObjectURL(blob);
            state.objectUrl = objectUrl;

            const img = ownerDocument.createElement('img');
            img.src = objectUrl;
            img.alt = '';
            img.style.width = '256px';
            img.style.height = '256px';
            img.style.display = 'block';
            img.onerror = () => {
              failOverlay();
            };
            container.appendChild(img);
          })
          .catch(() => {
            if (!controller.signal.aborted) failOverlay();
          });

        return container;
      },
      releaseTile: (tile: HTMLElement | null) => {
        if (!tile) return;
        const entry = activeRequests.get(tile);
        if (!entry) return;
        entry.controller.abort();
        if (entry.objectUrl) {
          URL.revokeObjectURL(entry.objectUrl);
        }
        activeRequests.delete(tile);
      },
    };

    map.overlayMapTypes.insertAt(
      0,
      authenticatedTileLayer as unknown as Parameters<typeof map.overlayMapTypes.insertAt>[1]
    );

    return () => {
      disposed = true;
      for (const [, entry] of activeRequests) {
        entry.controller.abort();
        if (entry.objectUrl) {
          URL.revokeObjectURL(entry.objectUrl);
        }
      }
      activeRequests.clear();
      map.overlayMapTypes.clear();
    };
  }, [map, enabled, mapType, onUnavailable]);

  return null;
};

const StationMarker: React.FC<{
  station: MonitoringStation;
  useAdvanced: boolean;
  onSelect: (station: MonitoringStation) => void;
}> = ({ station, useAdvanced, onSelect }) => {
  const reading = getRecentMeasuredStationReading(station);
  if (!reading) return null;

  const cat = reading.kind === 'aqi'
    ? categorizeAqi(reading.value, station.aqiIndexCode)
    : null;
  const valueLabel = reading.kind === 'aqi'
    ? `AQI ${reading.value}`
    : `${reading.kind === 'pm25' ? 'PM2.5' : 'PM10'} ${reading.value}`;
  const readingTime = formatReadingTimestamp(new Date(reading.timestampMs).toISOString());
  const title = `${station.name}${station.city ? `, ${station.city}` : ''} · Measured ${valueLabel} · ${station.source} · ${readingTime}`;

  if (!useAdvanced) {
    return (
      <Marker
        position={{ lat: station.latitude, lng: station.longitude }}
        onClick={() => onSelect(station)}
        label={{ text: valueLabel, color: '#FAF7F0', fontSize: '10px', fontWeight: '600' }}
        title={title}
      />
    );
  }

  return (
    <AdvancedMarker
      position={{ lat: station.latitude, lng: station.longitude }}
      onClick={() => onSelect(station)}
      title={title}
    >
      <div
        className="px-2.5 py-1 rounded-full border-2 border-[#FAF7F0] text-[#FAF7F0] text-xs font-mono font-semibold tabular-nums shadow-md cursor-pointer hover:scale-105 transition-transform"
        style={{ backgroundColor: cat?.markerBg ?? '#386A72' }}
      >
        <span className="block">{valueLabel}</span>
        <span className="block text-[9px] font-sans font-medium">Measured</span>
      </div>
    </AdvancedMarker>
  );
};

const FamilyMemberMarker: React.FC<{
  member: UserLocation;
  useAdvanced: boolean;
  onSelect: (member: UserLocation) => void;
}> = ({ member, useAdvanced, onSelect }) => {
  const initials = member.display_name
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  if (!useAdvanced) {
    return (
      <Marker
        position={{ lat: member.latitude, lng: member.longitude }}
        onClick={() => onSelect(member)}
        label={{ text: initials || 'FM', color: '#FAF7F0', fontSize: '10px', fontWeight: '600' }}
        title={`${member.display_name} (Connected Family Member)`}
      />
    );
  }

  return (
    <AdvancedMarker
      position={{ lat: member.latitude, lng: member.longitude }}
      onClick={() => onSelect(member)}
      title={`${member.display_name} (Connected Family Member)`}
    >
      <div className="flex flex-col items-center cursor-pointer">
        <div className="w-8 h-8 rounded-full bg-[#66836B] border-2 border-[#FAF7F0] text-[#FAF7F0] text-xs font-semibold flex items-center justify-center shadow-md">
          {initials}
        </div>
        <span className="mt-0.5 px-1.5 py-0.5 rounded bg-[#FAF7F0]/95 border border-[#DED7CA] text-[10px] font-medium text-[#302F2C] whitespace-nowrap shadow-xs">
          {member.display_name.split(' ')[0]}
        </span>
      </div>
    </AdvancedMarker>
  );
};

export const InteractiveMapView: React.FC<InteractiveMapViewProps> = ({
  mapsApiKey,
  mapsMapId,
  userName,
  userCoords,
  ownLocation,
  memberLocations,
  stations,
  stationsMessage,
  consentedCommunityIds,
  onRequestGpsUpdate,
  onDisableSharing,
  onSelectReportForDetails,
}) => {
  const [heatmapState, dispatchHeatmapAction] = useReducer(
    aqiMapOverlayReducer,
    initialAqiMapOverlayState
  );
  const { enabled: heatmapEnabled, unavailable: heatmapUnavailable } = heatmapState;
  const [heatmapType, setHeatmapType] = useState<HeatmapLayerType>('IND_CPCB');
  const [stationFreshnessRevision, setStationFreshnessRevision] = useState(0);
  const [selectedCoords, setSelectedCoords] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [inspectedReport, setInspectedReport] = useState<AirQualityReport | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsMessage, setGpsMessage] = useState<string | null>(null);

  const [selectedMarkerRef, selectedMarker] = useAdvancedMarkerRef();
  const [activeMemberInfo, setActiveMemberInfo] = useState<UserLocation | null>(null);

  const hasCloudMapId = Boolean(mapsMapId && mapsMapId.trim().length > 0);
  const recentMeasuredStations = stations.filter((station) =>
    getRecentMeasuredStationReading(station)
  );
  useEffect(() => {
    let nextExpiryMs = Number.POSITIVE_INFINITY;
    for (const station of stations) {
      const reading = getRecentMeasuredStationReading(station);
      if (reading) {
        nextExpiryMs = Math.min(
          nextExpiryMs,
          reading.timestampMs + MAX_LIVE_STATION_READING_AGE_MS + 1
        );
      }
    }

    if (!Number.isFinite(nextExpiryMs)) return;
    const timer = window.setTimeout(
      () => setStationFreshnessRevision((revision) => revision + 1),
      Math.max(0, nextExpiryMs - Date.now())
    );
    return () => window.clearTimeout(timer);
  }, [stations, stationFreshnessRevision]);
  const handleHeatmapUnavailable = useCallback(() => {
    dispatchHeatmapAction({ type: 'tile-unavailable' });
  }, []);

  const inspectLocation = useCallback(async (lat: number, lng: number, label?: string) => {
    setSelectedCoords({
      lat,
      lng,
      label: label || `Selected Point (${lat.toFixed(3)}°N, ${lng.toFixed(3)}°E)`,
    });
    setActiveMemberInfo(null);
    setInspectedReport(null);
    setLoadingInspect(true);
    setInspectError(null);
    try {
      const report = await fetchCurrentAirQuality(lat, lng, label);
      setInspectedReport(report);
    } catch (err) {
      setInspectError(
        err instanceof Error
          ? err.message
          : 'Air quality data currently unavailable for this location.'
      );
    } finally {
      setLoadingInspect(false);
    }
  }, []);

  const handleMapClick = useCallback(
    (ev: MapMouseEvent) => {
      const latLng = ev.detail.latLng;
      if (!latLng) return;
      void inspectLocation(latLng.lat, latLng.lng);
    },
    [inspectLocation]
  );

  const handleStationSelect = useCallback(
    (st: MonitoringStation) => {
      const label = st.city ? `${st.name}, ${st.city}` : st.name;
      void inspectLocation(st.latitude, st.longitude, label);
    },
    [inspectLocation]
  );

  const handleGpsClick = async () => {
    setGpsBusy(true);
    setGpsMessage(null);
    try {
      await onRequestGpsUpdate();
      setGpsMessage('Current GPS coordinates updated.');
    } catch (err) {
      setGpsMessage(err instanceof Error ? err.message : 'Could not update GPS coordinates.');
    } finally {
      setGpsBusy(false);
    }
  };

  const sharingActive = ownLocation?.sharing_status === 'active';
  const inspectedCategory = categorizeAqi(
    inspectedReport?.aqi ?? null,
    inspectedReport?.aqiIndexCode
  );
  const currentUserPosition = {
    lat: ownLocation?.latitude ?? userCoords.lat,
    lng: ownLocation?.longitude ?? userCoords.lng,
  };

  return (
    <div className="space-y-4">
      {/* Privacy & Map Controls Bar */}
      <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3">
          {sharingActive ? (
            <ShieldCheck className="w-5 h-5 text-[#66836B] shrink-0 mt-0.5 sm:mt-0" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-[#85877F] shrink-0 mt-0.5 sm:mt-0" />
          )}
          <div>
            <p className="text-sm font-medium text-[#302F2C]">
              {sharingActive
                ? `Location sharing active with ${ownLocation?.authorized_viewer_ids.length || 0} authorized group member(s)`
                : 'Location sharing is OFF (private to you only)'}
            </p>
            <p className="text-xs text-[#85877F]">
              {consentedCommunityIds.size === 0
                ? 'Enable sharing inside a Family Group first if you want trusted members to see your marker.'
                : `Consented in ${consentedCommunityIds.size} group(s). Your coordinates are never broadcast publicly.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleGpsClick}
            disabled={gpsBusy}
            className="px-3.5 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
          >
            <LocateFixed className="w-3.5 h-3.5" />
            <span>{gpsBusy ? 'Locating...' : 'Update My Location'}</span>
          </button>

          {sharingActive && (
            <button
              type="button"
              onClick={() => void onDisableSharing()}
              className="px-3.5 py-2 rounded-lg bg-[#FAF7F0] border border-[#B63838]/50 text-[#B63838] text-xs font-medium hover:bg-[#B63838]/10 transition-colors whitespace-nowrap"
            >
              Pause Sharing
            </button>
          )}
        </div>
      </div>

      {gpsMessage && (
        <p className="text-xs text-[#642D3D] px-1">{gpsMessage}</p>
      )}

      {/* Map Viewport + Side Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-8 bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl overflow-hidden flex flex-col">
          {/* Heatmap Toolbar */}
          <div className="px-4 py-3 border-b border-[#DED7CA] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[#85877F]">
              <Layers className="w-4 h-4 text-[#642D3D]" />
              <span className="font-medium text-[#302F2C]">Click anywhere on the map to inspect AQI</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => dispatchHeatmapAction({ type: 'toggle' })}
                className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                  heatmapEnabled
                    ? 'bg-[#642D3D] text-[#FAF7F0] border-[#642D3D]'
                    : 'bg-[#F1E8D8] text-[#302F2C] border-[#DED7CA]'
                }`}
              >
                {heatmapEnabled ? 'Heatmap: On' : 'Heatmap: Off'}
              </button>

              {heatmapEnabled && (
                <select
                  aria-label="Heatmap index type"
                  value={heatmapType}
                  onChange={(e) => setHeatmapType(e.target.value as HeatmapLayerType)}
                  className="px-2.5 py-1.5 rounded-md bg-[#F1E8D8] border border-[#DED7CA] text-xs text-[#302F2C] focus:outline-none"
                >
                  <option value="IND_CPCB">India CPCB AQI</option>
                  <option value="UAQI_RED_GREEN">Universal AQI</option>
                  <option value="US_AQI">US EPA AQI</option>
                </select>
              )}
            </div>
          </div>

          {/* Google Maps Canvas */}
          <div className="relative h-[500px] lg:h-[580px] w-full">
            {mapsApiKey ? (
              <APIProvider
                apiKey={mapsApiKey}
                libraries={hasCloudMapId ? ['marker'] : undefined}
                language="en"
                region="IN"
              >
                <GoogleMap
                  defaultCenter={userCoords}
                  defaultZoom={10}
                  {...(hasCloudMapId ? { mapId: mapsMapId } : {})}
                  gestureHandling="greedy"
                  onClick={handleMapClick}
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  style={{ width: '100%', height: '100%' }}
                >
                  <HeatmapOverlayController
                    enabled={heatmapEnabled}
                    mapType={heatmapType}
                    onUnavailable={handleHeatmapUnavailable}
                  />
                  <MapViewportSync coords={userCoords} />

                  {/* Current User Marker */}
                  {hasCloudMapId ? (
                    <AdvancedMarker
                      position={currentUserPosition}
                      title={`${userName} (Your Location)`}
                    >
                      <div className="flex flex-col items-center">
                        <div className="w-6 h-6 rounded-full bg-[#642D3D] border-3 border-[#FAF7F0] shadow-lg flex items-center justify-center">
                          <div className="w-2 h-2 rounded-full bg-[#FAF7F0]" />
                        </div>
                        <span className="mt-0.5 px-1.5 py-0.5 rounded bg-[#642D3D] text-[#FAF7F0] text-[10px] font-medium whitespace-nowrap shadow-xs">
                          You
                        </span>
                      </div>
                    </AdvancedMarker>
                  ) : (
                    <Marker
                      position={currentUserPosition}
                      label={{ text: 'You', color: '#FAF7F0', fontSize: '10px', fontWeight: '600' }}
                      title={`${userName} (Your Location)`}
                    />
                  )}

                  {/* Authorized Connected Family Members */}
                  {memberLocations.map((member) => (
                    <FamilyMemberMarker
                      key={member.user_id}
                      member={member}
                      useAdvanced={hasCloudMapId}
                      onSelect={(m) => {
                        setActiveMemberInfo(m);
                        void inspectLocation(m.latitude, m.longitude, `${m.display_name}'s Area`);
                      }}
                    />
                  ))}

                  {/* Genuine Monitoring Stations (when configured) */}
                  {recentMeasuredStations.map((st) => (
                    <StationMarker
                      key={st.id}
                      station={st}
                      useAdvanced={hasCloudMapId}
                      onSelect={handleStationSelect}
                    />
                  ))}

                  {/* Selected Location Pin */}
                  {selectedCoords &&
                    (hasCloudMapId ? (
                      <AdvancedMarker
                        ref={selectedMarkerRef}
                        position={{ lat: selectedCoords.lat, lng: selectedCoords.lng }}
                        title={selectedCoords.label}
                      >
                        <div className="w-7 h-7 rounded-full border-2 border-[#302F2C] bg-[#FAF7F0]/90 flex items-center justify-center shadow-md">
                          <div className="w-2.5 h-2.5 rounded-full bg-[#B63838]" />
                        </div>
                      </AdvancedMarker>
                    ) : (
                      <Marker
                        position={{ lat: selectedCoords.lat, lng: selectedCoords.lng }}
                        title={selectedCoords.label}
                      />
                    ))}

                  {selectedCoords &&
                    inspectedReport &&
                    (hasCloudMapId ? (
                      selectedMarker ? (
                        <InfoWindow
                          anchor={selectedMarker}
                          onCloseClick={() => setSelectedCoords(null)}
                          maxWidth={240}
                        >
                          <div className="text-[#302F2C] p-1">
                            <p className="text-xs font-semibold mb-1">{inspectedReport.locationName}</p>
                            <p className="text-sm font-mono font-semibold tabular-nums">
                              {inspectedReport.aqi ?? '--'} ({inspectedReport.aqiDisplayName}) ·{' '}
                              {inspectedReport.category}
                            </p>
                            <p className="text-[11px] text-[#85877F] mt-1">{inspectedReport.source}</p>
                          </div>
                        </InfoWindow>
                      ) : null
                    ) : (
                      <InfoWindow
                        position={{ lat: selectedCoords.lat, lng: selectedCoords.lng }}
                        onCloseClick={() => setSelectedCoords(null)}
                        maxWidth={240}
                      >
                        <div className="text-[#302F2C] p-1">
                          <p className="text-xs font-semibold mb-1">{inspectedReport.locationName}</p>
                          <p className="text-sm font-mono font-semibold tabular-nums">
                            {inspectedReport.aqi ?? '--'} ({inspectedReport.aqiDisplayName}) ·{' '}
                            {inspectedReport.category}
                          </p>
                          <p className="text-[11px] text-[#85877F] mt-1">{inspectedReport.source}</p>
                        </div>
                      </InfoWindow>
                    ))}
                </GoogleMap>
              </APIProvider>
            ) : (
              <LeafletMapView
                userCoords={userCoords}
                currentUserPosition={currentUserPosition}
                userName={userName}
                memberLocations={memberLocations}
                stations={recentMeasuredStations}
                selectedCoords={selectedCoords}
                inspectedReport={inspectedReport}
                heatmapEnabled={heatmapEnabled}
                heatmapType={heatmapType}
                onHeatmapUnavailable={handleHeatmapUnavailable}
                onMapClick={(lat, lng) => {
                  void inspectLocation(lat, lng, 'Selected Map Location');
                }}
                onSelectMember={(m) => {
                  setActiveMemberInfo(m);
                  void inspectLocation(m.latitude, m.longitude, `${m.display_name}'s Area`);
                }}
                onSelectStation={handleStationSelect}
              />
            )}
            {heatmapUnavailable && (
              <div
                role="status"
                className="absolute left-3 right-3 top-3 z-[1000] rounded-lg bg-[#FAF7F0]/95 px-3 py-2 text-xs text-[#642D3D] shadow"
              >
                AQI heatmap unavailable; overlay turned off. Only directly measured station readings
                timestamped within 3 hours are shown. PM readings are not converted to AQI, and no
                values are interpolated or forecast.
              </div>
            )}
          </div>

          {/* Map Marker Legend */}
          <div className="px-4 py-3 border-t border-[#DED7CA] flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs text-[#85877F]">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-[#642D3D] inline-block" />
                <span>Your Location</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-[#66836B] inline-block" />
                <span>Connected Family Member</span>
              </span>
              {recentMeasuredStations.length > 0 && (
                <span className="inline-flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-[#C18B4A] inline-block" />
                  <span>Recent measured station reading</span>
                </span>
              )}
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-3 rounded-full border-2 border-[#302F2C] bg-[#B63838] inline-block" />
                <span>Selected Point</span>
              </span>
            </div>
            {!mapsApiKey ? (
              <span className="text-[11px] text-[#66836B] font-medium">
                OpenStreetMap (OSM) interactive map active
              </span>
            ) : !hasCloudMapId ? (
              <span className="text-[11px] text-[#85877F]">
                Standard pin fallback active (configure{' '}
                <code className="font-mono text-[#302F2C]">VITE_GOOGLE_MAPS_MAP_ID</code> for vector{' '}
                <code className="font-mono text-[#302F2C]">AdvancedMarker</code> mode)
              </span>
            ) : null}
          </div>
        </div>

        {/* Right Side Inspector Panel */}
        <aside className="lg:col-span-4 bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-[#642D3D] mb-1">Location AQI Inspector</p>
            <h2 className="text-lg font-semibold text-[#302F2C] mb-4">
              {selectedCoords ? selectedCoords.label : 'Select a marker or map point'}
            </h2>

            {activeMemberInfo && (
              <div className="mb-4 p-3.5 rounded-xl bg-[#A3B1A0]/20 border border-[#A3B1A0]">
                <p className="text-xs font-medium text-[#66836B]">Connected Member Location</p>
                <p className="text-sm font-semibold text-[#302F2C] mt-0.5">
                  {activeMemberInfo.display_name}
                </p>
                <p className="text-xs font-mono text-[#85877F] mt-1 tabular-nums">
                  {activeMemberInfo.latitude.toFixed(4)}°N, {activeMemberInfo.longitude.toFixed(4)}°E
                </p>
              </div>
            )}

            {loadingInspect ? (
              <div className="py-8 space-y-3">
                <div className="h-10 w-28 bg-[#DED7CA]/40 rounded animate-pulse" />
                <div className="h-4 w-full bg-[#DED7CA]/40 rounded animate-pulse" />
                <div className="h-4 w-2/3 bg-[#DED7CA]/40 rounded animate-pulse" />
              </div>
            ) : inspectError ? (
              <div className="space-y-3">
                <p className="text-sm font-medium text-[#B63838]">{inspectError}</p>
                {selectedCoords && (
                  <button
                    type="button"
                    onClick={() =>
                      void inspectLocation(selectedCoords.lat, selectedCoords.lng, selectedCoords.label)
                    }
                    className="px-3.5 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            ) : inspectedReport ? (
              <div className="space-y-4">
                <div>
                  <p className="text-xs text-[#85877F] mb-1">
                    {inspectedReport.aqiDisplayName} ({inspectedCategory.rangeLabel})
                  </p>
                  <div className="flex items-baseline gap-3">
                    <span
                      className="text-5xl font-semibold tabular-nums"
                      style={{ color: inspectedCategory.textColor }}
                    >
                      {inspectedReport.aqi ?? '--'}
                    </span>
                    <div>
                      <p
                        className="text-base font-semibold"
                        style={{ color: inspectedCategory.textColor }}
                      >
                        {inspectedReport.category}
                      </p>
                      <p className="text-xs text-[#85877F]">
                        {inspectedReport.dominantPollutant
                          ? `Dominant: ${inspectedReport.dominantPollutant}`
                          : 'Dominant unavailable'}
                      </p>
                    </div>
                  </div>
                </div>

                <p className="text-xs text-[#302F2C] leading-relaxed">
                  {inspectedCategory.summary}
                </p>

                <div className="border-t border-[#DED7CA] pt-3 space-y-2">
                  {inspectedReport.pollutants.slice(0, 4).map((p) => (
                    <div key={p.code} className="flex items-center justify-between text-xs">
                      <span className="text-[#85877F]">{p.displayName}</span>
                      <span className="font-mono text-[#302F2C] tabular-nums">
                        {p.value !== null ? `${p.value} ${p.units || ''}` : 'Unavailable'}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="border-t border-[#DED7CA] pt-3 text-xs text-[#85877F] space-y-1">
                  <p>
                    Source: {inspectedReport.source} ·{' '}
                    {inspectedReport.measurementStatus === 'measured'
                      ? 'Measured'
                      : inspectedReport.measurementStatus === 'estimated'
                        ? 'Estimated Model'
                        : 'Unavailable'}
                  </p>
                  <p>Updated: {formatReadingTimestamp(inspectedReport.timestamp)}</p>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectReportForDetails(inspectedReport)}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors"
                >
                  Open Full Air Quality Report
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-sm text-[#85877F] leading-relaxed">
                  Tap a connected family member badge or click any street or neighborhood on the map
                  to retrieve genuine air quality and pollutant levels.
                </p>
                <div className="border-t border-[#DED7CA] pt-4">
                  <p className="text-xs font-medium text-[#302F2C] mb-2">
                    Nearby Monitoring Stations
                  </p>
                  {recentMeasuredStations.length === 0 ? (
                    <p className="text-xs text-[#85877F] leading-relaxed">
                      {stations.length > 0
                        ? 'No recent measured station readings are available. Older readings, model estimates, and forecasts are not plotted.'
                        : stationsMessage ||
                          'No recent measured station readings are available. Click directly anywhere on the map above to inspect coordinate-level data.'}
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-[260px] overflow-y-auto">
                      {recentMeasuredStations.map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => handleStationSelect(st)}
                          className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-[#F1E8D8]/60 hover:bg-[#F1E8D8] text-left transition-colors"
                        >
                          <span className="text-xs font-medium text-[#302F2C] truncate">
                            {st.name}
                            {st.city ? `, ${st.city}` : ''}
                          </span>
                          <span className="text-xs font-mono font-semibold tabular-nums text-[#642D3D] shrink-0 ml-2">
                            {(() => {
                              const reading = getRecentMeasuredStationReading(st);
                              if (!reading) return '--';
                              if (reading.kind === 'aqi') return `AQI ${reading.value}`;
                              return `${reading.kind === 'pm25' ? 'PM2.5' : 'PM10'} ${reading.value} µg/m³`;
                            })()}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
