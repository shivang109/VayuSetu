import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { SmogAwareRoutePlan } from '../types/domain';

interface LeafletRouteMapViewProps {
  plan: SmogAwareRoutePlan;
  selectedRouteId: string | null;
  onSelectRoute: (routeId: string) => void;
}

export const LeafletRouteMapView: React.FC<LeafletRouteMapViewProps> = ({
  plan,
  selectedRouteId,
  onSelectRoute,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [plan.origin.latitude, plan.origin.longitude],
      zoom: 11,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    layerGroupRef.current = layerGroup;
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    const bounds = L.latLngBounds([]);

    // Draw origin and destination markers
    const createPillIcon = (text: string, bgColor: string) => {
      return L.divIcon({
        html: `
          <div style="background:${bgColor}; color:#FAF7F0; font-size:10px; font-weight:700; padding:3px 8px; border-radius:12px; box-shadow:0 2px 5px rgba(0,0,0,0.3); white-space:nowrap; text-align:center;">
            ${text}
          </div>
        `,
        className: 'leaflet-pill-marker',
        iconSize: [60, 20],
        iconAnchor: [30, 10],
      });
    };

    const originMarker = L.marker([plan.origin.latitude, plan.origin.longitude], {
      icon: createPillIcon('Origin', '#302F2C'),
    }).addTo(group);
    originMarker.bindPopup(`<strong>Origin:</strong> ${plan.origin.label}`);
    bounds.extend([plan.origin.latitude, plan.origin.longitude]);

    const destMarker = L.marker([plan.destination.latitude, plan.destination.longitude], {
      icon: createPillIcon('Destination', '#B63838'),
    }).addTo(group);
    destMarker.bindPopup(`<strong>Destination:</strong> ${plan.destination.label}`);
    bounds.extend([plan.destination.latitude, plan.destination.longitude]);

    // Order polylines so selected is drawn last
    const ordered = [...plan.routes].sort((a, b) =>
      a.routeId === selectedRouteId ? 1 : b.routeId === selectedRouteId ? -1 : 0
    );

    for (const route of ordered) {
      if (route.path.length === 0) continue;
      const latLngs = route.path.map((pt) => [pt.lat, pt.lng] as [number, number]);

      latLngs.forEach((pt) => bounds.extend(pt));

      const isSelected = route.routeId === selectedRouteId;
      const isRecommended = route.routeId === plan.recommendedRouteId;
      const color = isSelected
        ? isRecommended
          ? '#66836B'
          : '#642D3D'
        : '#85877F';

      const polyline = L.polyline(latLngs, {
        color,
        weight: isSelected ? 6 : 4,
        opacity: isSelected ? 0.95 : 0.45,
      }).addTo(group);

      polyline.on('click', () => onSelectRoute(route.routeId));
      polyline.bindPopup(`
        <div style="font-size:12px;">
          <strong>${route.label}</strong><br/>
          <span>${route.distanceKm.toFixed(1)} km · ${route.durationText}</span><br/>
          <span style="font-weight:600; color:${color};">Corridor AQI: ${route.averageAqi ?? 'N/A'}</span>
        </div>
      `);
    }

    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [40, 40] });
    }
  }, [plan, selectedRouteId, onSelectRoute]);

  return (
    <div
      ref={containerRef}
      className="w-full h-full min-h-[460px]"
      style={{ background: '#FAF7F0' }}
    />
  );
};
