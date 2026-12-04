'use strict';
/* global L */
// Harita projeksiyonu: tarkov.dev'in açık kaynak kodundaki getCRS/applyRotation/pos ile aynı
// (github.com/the-hideout/tarkov-dev src/pages/map/index.jsx). Masaüstü pencereleri ve telefon sayfası ortak kullanır.

function applyRotation(latLng, rotation) {
  if (!latLng.lng && !latLng.lat) return L.latLng(0, 0);
  if (!rotation) return latLng;
  const a = (rotation * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const { lng: x, lat: y } = latLng;
  return L.latLng(x * s + y * c, x * c - y * s);
}
function getCRS(md) {
  let sx = 1, sy = 1, mx = 0, my = 0;
  if (md.transform) {
    sx = md.transform[0];
    sy = md.transform[2] * -1;
    mx = md.transform[1];
    my = md.transform[3];
  }
  return L.extend({}, L.CRS.Simple, {
    transformation: new L.Transformation(sx, mx, sy, my),
    projection: L.extend({}, L.Projection.LonLat, {
      project: (ll) => L.Projection.LonLat.project(applyRotation(ll, md.coordinateRotation)),
      unproject: (p) => applyRotation(L.Projection.LonLat.unproject(p), md.coordinateRotation * -1),
    }),
  });
}
const pos = (p) => [p.z, p.x];
const getBounds = (b) => (b ? L.latLngBounds([b[0][1], b[0][0]], [b[1][1], b[1][0]]) : undefined);

// tarkov.dev maps.json içinden etkileşimli harita ayarı
function findInteractiveMap(mapsJson, normalizedName) {
  for (const g of mapsJson || []) {
    for (const m of g.maps || []) {
      if (m.projection !== 'interactive') continue;
      if (m.key === normalizedName || g.normalizedName === normalizedName || (m.altMaps || []).includes(normalizedName)) return m;
    }
  }
  return null;
}

// Yükseklik ve konuma göre kat (tarkov.dev markerIsOnLayer mantığı). '' = zemin
function floorAt(md, p) {
  for (const layer of md.layers || []) {
    if (!layer.svgLayer && typeof layer.tilePath !== 'string') continue;
    for (const ext of layer.extents || []) {
      if (!(p.y >= ext.height[0] && p.y < ext.height[1])) continue;
      if (!ext.bounds) return layer.name;
      if (ext.bounds.some((b) => getBounds(b).contains(pos(p)))) return layer.name;
    }
  }
  return '';
}

// Ok yönü: oyun dünyasında 5 m ileriyi aynı projeksiyonla ekrana çevir, açıyı ekranda ölç (derece, +x'ten saat yönünde)
function screenHeading(map, s) {
  const p = s.position;
  const a = map.latLngToLayerPoint(pos(p));
  const b = map.latLngToLayerPoint(pos({ x: p.x + s.forward.x * 5, z: p.z + s.forward.z * 5 }));
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

if (typeof module === 'object' && module.exports) module.exports = { findInteractiveMap };
