import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AirQualityReport, MonitoringStation, UserLocation } from '../types/domain';
import { authFetch } from '../services/apiClient';
import { categorizeAqi, formatReadingTimestamp } from '../utils/aqiCalculator';
import { getRecentMeasuredStationReading } from '../utils/aqiMapFallback';

type HeatmapLayerType = 'IND_CPCB' | 'UAQI_RED_GREEN' | 'US_AQI';

class AuthenticatedAqiTileLayer extends L.GridLayer {
  private readonly mapType: HeatmapLayerType;
  private readonly activeTiles = new Map<HTMLImageElement, {
    controller: AbortController;
    objectUrl?: string;
  }>();

  constructor(mapType: HeatmapLayerType) {
    super({ tileSize: 256, maxZoom: 16, maxNativeZoom: 15, opacity: 0.55, zIndex: 500 });
    this.mapType = mapType;
    this.on('tileunload', ({ tile }) => this.releaseTile(tile));
  }

  protected createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const tile = document.createElement('img');
    tile.alt = '';

    const tileCount = 1 << coords.z;
    if (coords.y < 0 || coords.y >= tileCount) {
      done(undefined, tile);
      return tile;
    }

    const x = ((coords.x % tileCount) + tileCount) % tileCount;
    const controller = new AbortController();
    const state: { controller: AbortController; objectUrl?: string } = { controller };
    this.activeTiles.set(tile, state);

    void authFetch(`/api/aqi/tile/${this.mapType}/${coords.z}/${x}/${coords.y}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`AQI tile request failed (${response.status}).`);
        }

        const blob = await response.blob();
        if (!blob.size) throw new Error('AQI tile response was empty.');
        if (controller.signal.aborted) return;

        const objectUrl = URL.createObjectURL(blob);
        state.objectUrl = objectUrl;
        tile.onload = () => {
          if (!controller.signal.aborted) done(undefined, tile);
        };
        tile.onerror = () => {
          if (controller.signal.aborted) return;
          this.releaseTile(tile);
          done(new Error('AQI tile image could not be decoded.'), tile);
        };
        tile.src = objectUrl;
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        this.releaseTile(tile);
        done(error instanceof Error ? error : new Error('AQI tile request failed.'), tile);
      });

    return tile;
  }

  private releaseTile(tile: HTMLImageElement): void {
    const state = this.activeTiles.get(tile);
    if (!state) return;
    state.controller.abort();
    if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
    this.activeTiles.delete(tile);
  }
}

interface LeafletMapViewProps {
  userCoords: { lat: number; lng: number };
  currentUserPosition: { lat: number; lng: number };
  userName: string;
  memberLocations: UserLocation[];
  stations: MonitoringStation[];
  selectedCoords: { lat: number; lng: number; label: string } | null;
  inspectedReport: AirQualityReport | null;
  heatmapEnabled: boolean;
  heatmapType: 'IND_CPCB' | 'UAQI_RED_GREEN' | 'US_AQI';
  onHeatmapUnavailable: () => void;
  onMapClick: (lat: number, lng: number) => void;
  onSelectMember: (member: UserLocation) => void;
  onSelectStation: (station: MonitoringStation) => void;
}

export const LeafletMapView: React.FC<LeafletMapViewProps> = ({
  userCoords,
  currentUserPosition,
  userName,
  memberLocations,
  stations,
  selectedCoords,
  inspectedReport,
  heatmapEnabled,
  heatmapType,
  onHeatmapUnavailable,
  onMapClick,
  onSelectMember,
  onSelectStation,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const heatmapLayerRef = useRef<L.GridLayer | null>(null);

  // Initialize Map
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [currentUserPosition.lat, currentUserPosition.lng],
      zoom: 10,
      zoomControl: true,
    });

    // Free OpenStreetMap Tiles
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
    }).addTo(map);

    const markersGroup = L.layerGroup().addTo(map);
    markersLayerRef.current = markersGroup;
    mapInstanceRef.current = map;

    map.on('click', (e: L.LeafletMouseEvent) => {
      onMapClick(e.latlng.lat, e.latlng.lng);
    });

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Update Heatmap Overlay
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (!heatmapEnabled) return;

    const overlay = new AuthenticatedAqiTileLayer(heatmapType);
    const handleTileError = () => onHeatmapUnavailable();
    overlay.on('tileerror', handleTileError);
    overlay.addTo(map);
    heatmapLayerRef.current = overlay;

    return () => {
      overlay.off('tileerror', handleTileError);
      map.removeLayer(overlay);
      if (heatmapLayerRef.current === overlay) heatmapLayerRef.current = null;
    };
  }, [heatmapEnabled, heatmapType, onHeatmapUnavailable]);

  // Update Markers
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = markersLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();

    // Helper for HTML marker icons
    const createCustomIcon = (htmlContent: string, size = 30) => {
      return L.divIcon({
        html: htmlContent,
        className: 'custom-leaflet-marker',
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
        popupAnchor: [0, -size / 2],
      });
    };

    // 1. Current User Marker
    const userIconHtml = `
      <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
        <div style="width:24px; height:24px; border-radius:50%; background:#642D3D; border:3px solid #FAF7F0; box-shadow:0 2px 6px rgba(0,0,0,0.3); display:flex; align-items:center; justify-content:center;">
          <div style="width:8px; height:8px; border-radius:50%; background:#FAF7F0;"></div>
        </div>
        <span style="margin-top:2px; padding:1px 6px; border-radius:4px; background:#642D3D; color:#FAF7F0; font-size:10px; font-weight:600; white-space:nowrap; box-shadow:0 1px 3px rgba(0,0,0,0.2);">
          You
        </span>
      </div>
    `;
    const userMarker = L.marker([currentUserPosition.lat, currentUserPosition.lng], {
      icon: createCustomIcon(userIconHtml, 36),
      title: `${userName} (Your Location)`,
    }).addTo(group);
    userMarker.bindPopup(`<strong>${userName}</strong><br/><span style="font-size:11px; color:#555;">Your current GPS location</span>`);

    // 2. Family / Community Members
    memberLocations.forEach((m) => {
      const initials = (m.display_name || 'U').slice(0, 2).toUpperCase();
      const memberIconHtml = `
        <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
          <div style="width:24px; height:24px; border-radius:50%; background:#66836B; border:2px solid #FAF7F0; box-shadow:0 2px 5px rgba(0,0,0,0.25); display:flex; align-items:center; justify-content:center; color:#FAF7F0; font-size:10px; font-weight:bold;">
            ${initials}
          </div>
          <span style="margin-top:2px; padding:1px 5px; border-radius:4px; background:#66836B; color:#FAF7F0; font-size:9px; font-weight:500; white-space:nowrap;">
            ${m.display_name.split(' ')[0]}
          </span>
        </div>
      `;
      const marker = L.marker([m.latitude, m.longitude], {
        icon: createCustomIcon(memberIconHtml, 32),
        title: `${m.display_name}'s Shared Location`,
      }).addTo(group);

      marker.on('click', () => {
        onSelectMember(m);
      });
      marker.bindPopup(`
        <div style="font-size:12px; line-height:1.4;">
          <strong>${m.display_name}</strong><br/>
          <span style="color:#66836B; font-weight:500;">Connected Family Member</span><br/>
          <span style="font-size:11px; color:#666;">${m.latitude.toFixed(4)}°N, ${m.longitude.toFixed(4)}°E</span>
        </div>
      `);
    });

    // 3. Monitoring Stations
    stations.forEach((st) => {
      const reading = getRecentMeasuredStationReading(st);
      if (!reading) return;

      const isAqiReading = reading.kind === 'aqi';
      const valueLabel = isAqiReading
        ? `AQI ${reading.value}`
        : `${reading.kind === 'pm25' ? 'PM2.5' : 'PM10'} ${reading.value}`;
      const cat = isAqiReading ? categorizeAqi(reading.value, st.aqiIndexCode) : null;
      const readingTime = formatReadingTimestamp(new Date(reading.timestampMs).toISOString());
      const stationIconHtml = `
        <div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;" title="${st.name}">
          <div style="padding:2px 6px; border-radius:12px; background:${cat?.markerBg ?? '#386A72'}; border:2px solid #FAF7F0; box-shadow:0 2px 6px rgba(0,0,0,0.25); display:flex; align-items:center; gap:3px; color:#FAF7F0; font-size:10px; font-weight:700;">
            <span>${valueLabel}</span>
          </div>
        </div>
      `;
      const marker = L.marker([st.latitude, st.longitude], {
        icon: createCustomIcon(stationIconHtml, 36),
        title: `${st.name} · Measured ${valueLabel} · ${st.source} · ${readingTime}`,
      }).addTo(group);

      marker.on('click', () => {
        onSelectStation(st);
      });
      marker.bindPopup(`
        <div style="font-size:12px; line-height:1.4;">
          <strong>${st.name}</strong><br/>
          <span style="font-size:11px; color:#555;">${st.city || 'Monitoring Station'} · ${st.source}</span><br/>
          <div style="margin-top:4px; font-size:13px; font-weight:bold; color:${cat?.textColor ?? '#386A72'};">
            Measured ${valueLabel}${cat ? ` (${cat.label} · ${st.aqiDisplayName || cat.scaleName})` : ' · not an AQI'}
          </div>
          <span style="font-size:11px; color:#666;">Updated: ${readingTime}</span>
        </div>
      `);
    });

    // 4. Selected Location Marker & Info Window
    if (selectedCoords) {
      const selectedHtml = `
        <div style="width:28px; height:28px; border-radius:50%; border:3px solid #302F2C; background:#FAF7F0; display:flex; align-items:center; justify-content:center; box-shadow:0 3px 8px rgba(0,0,0,0.35);">
          <div style="width:10px; height:10px; border-radius:50%; background:#B63838;"></div>
        </div>
      `;
      const selMarker = L.marker([selectedCoords.lat, selectedCoords.lng], {
        icon: createCustomIcon(selectedHtml, 32),
        title: selectedCoords.label,
        zIndexOffset: 1000,
      }).addTo(group);

      if (inspectedReport) {
        const popupContent = `
          <div style="font-size:12px; line-height:1.4; color:#302F2C; padding:2px;">
            <div style="font-weight:600; font-size:13px; margin-bottom:2px;">${inspectedReport.locationName}</div>
            <div style="font-family:monospace; font-size:13px; font-weight:700; color:#B63838;">
              AQI: ${inspectedReport.aqi ?? '--'} (${inspectedReport.aqiDisplayName}) · ${inspectedReport.category}
            </div>
            <div style="font-size:11px; color:#85877F; margin-top:3px;">Source: ${inspectedReport.source}</div>
          </div>
        `;
        selMarker.bindPopup(popupContent).openPopup();
      }
    }
  }, [
    currentUserPosition,
    userName,
    memberLocations,
    stations,
    selectedCoords,
    inspectedReport,
    onSelectMember,
    onSelectStation,
  ]);

  return (
    <div className="relative w-full h-full min-h-[500px] lg:min-h-[580px] rounded-b-2xl overflow-hidden z-0">
      <div
        ref={mapContainerRef}
        className="w-full h-full min-h-[500px] lg:min-h-[580px]"
        style={{ background: '#FAF7F0' }}
      />
    </div>
  );
};
