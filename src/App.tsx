import React, { useState, useEffect, useRef } from "react";
import {
  MapPin,
  Layers,
  FileSpreadsheet,
  Download,
  AlertTriangle,
  RotateCcw,
  CheckCircle2,
  Trash2,
  HelpCircle,
  Clock,
  ExternalLink,
  ChevronRight,
  Route,
  Database,
  History,
  FileDown
} from "lucide-react";
import L from "leaflet";
// @ts-ignore
import logoImg from "./assets/images/bitmap_1781806092177.jpg";
import {
  LatLng,
  dmsToDecimal,
  decimalToDms,
  convertWgs84ToUtm22S,
  convertUtm22SToWgs84,
  haversineDistance
} from "./spatial_utils";

// Types
type CoordType = "wgs84_dms" | "wgs84_dd" | "sirgas2000_dms" | "sirgas2000_dd" | "utm22s";

interface QueryResult {
  queryPoint: LatLng;
  roadProjPoint: LatLng;
  roadDistanceToUser: number;
  isStrictlyInside: boolean;
  zone: {
    id: number;
    rodovia: string;
    km: string;
    superficie: string;
    tipo_trx: string;
    cod_snv: string;
    administra: string;
    municipio: string;
    n_oac: string;
    n_conexoes: string;
    fd?: string;
    outerBoundary: LatLng[];
  } | null;
  closestBridge: {
    id: string;
    name: string;
    id_n_s_oae: string;
    trecho: string;
    lng: number;
    lat: number;
    roadDistanceKm: number;
    bridgeDistanceToRoad?: number;
  } | null;
  pathCoords: LatLng[];
}

interface BatchRecord {
  id: number;
  latitude: string;
  longitude: string;
  originalInput: string;
  success: boolean;
  status: string;
  error?: string;
  result?: QueryResult;
}

interface SessionRecord {
  id: string;
  timestamp: string;
  queryMode: "Individual" | "Lote";
  inputRaw: string;
  inputType: CoordType;
  outputType: CoordType;
  outputCoordStr: string;
  lat: number;
  lng: number;
  dmsStr: string;
  utmX: number;
  utmY: number;
  status: string;
  rodovia: string;
  km: string;
  superficie: string;
  tipoTrecho: string;
  administracao: string;
  municipio: string;
  codSnv: string;
  faixaDominio: string;
  nOac: string;
  nConexoes: string;
  distanciaPistaM: string;
  ponteMaisProxima: string;
  distanciaPelaRodoviaKm: string;
  trechoEixo: string;
}

// Singular and compound coordinate string parsers
function parseSingleDmsVal(str: string): number {
  const match = str.match(/(\d+)\s*°\s*(\d+)\s*'\s*([\d.]+)\s*"\s*([NnSsWwOoEe])/);
  if (match) {
    const d = parseInt(match[1]);
    const m = parseInt(match[2]);
    const s = parseFloat(match[3]);
    const h = match[4].toUpperCase();
    return dmsToDecimal(d, m, s, h);
  }
  return NaN;
}

function extractCoordsFromLine(line: string, type: CoordType): { lat: number; lng: number } | null {
  const clean = line.trim();
  if (!clean) return null;

  if (type === "wgs84_dms" || type === "sirgas2000_dms") {
    // 1. Try matching with robust double-DMS regex
    const dmsRegex = /(\d+)\s*°\s*(\d+)\s*'\s*([\d.]+)\s*"\s*([NnSsWwOoEe])/g;
    const matches = [...clean.matchAll(dmsRegex)];
    if (matches.length >= 2) {
      const latD = parseInt(matches[0][1]);
      const latM = parseInt(matches[0][2]);
      const latS = parseFloat(matches[0][3]);
      const latH = matches[0][4].toUpperCase();

      const lngD = parseInt(matches[1][1]);
      const lngM = parseInt(matches[1][2]);
      const lngS = parseFloat(matches[1][3]);
      const lngH = matches[1][4].toUpperCase();

      const lat = dmsToDecimal(latD, latM, latS, latH);
      const lng = dmsToDecimal(lngD, lngM, lngS, lngH);
      return { lat, lng };
    }

    // 2. Fallback: split by delimiters and parse individually
    const parts = clean.split(/[;,\t\s]+/).map(p => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const lat = parseSingleDmsVal(parts[0]);
      const lng = parseSingleDmsVal(parts[1]);
      if (!isNaN(lat) && !isNaN(lng)) {
        return { lat, lng };
      }
    }
  } else if (type === "utm22s") {
    const parts = clean.split(/[;,\s\t]+/).map(p => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const p1 = parseFloat(parts[0].replace(",", "."));
      const p2 = parseFloat(parts[1].replace(",", "."));
      if (!isNaN(p1) && !isNaN(p2)) {
        let east = p1 < p2 ? p1 : p2;
        let north = p1 > p2 ? p1 : p2;
        const converted = convertUtm22SToWgs84(east, north);
        return converted;
      }
    }
  } else {
    // Decimal Degrees
    try {
      const parsed = parseDecimalInput(clean);
      if (!isNaN(parsed.lat) && !isNaN(parsed.lng)) {
        return parsed;
      }
    } catch {
      // Fallback regex
      const regex = /[-+]?[0-9]*\.?[0-9]+/g;
      const matches = clean.replace(/,/g, ".").match(regex);
      if (matches && matches.length >= 2) {
        return { lat: parseFloat(matches[0]), lng: parseFloat(matches[1]) };
      }
    }
  }
  return null;
}

function parseDecimalInput(text: string): { lat: number; lng: number } {
  const clean = text.trim();
  let parts: string[] = [];
  if (clean.includes(";")) {
    parts = clean.split(";");
  } else if (clean.includes(",") && (clean.includes(" ") || clean.includes("\t") || clean.includes("\n"))) {
    parts = clean.split(",");
  } else if (clean.includes(",") && !clean.includes(" ")) {
    parts = clean.split(",");
  } else {
    parts = clean.split(/\s+/);
  }
  
  parts = parts.map(p => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const lat = parseFloat(parts[0].replace(",", "."));
    const lng = parseFloat(parts[1].replace(",", "."));
    if (!isNaN(lat) && !isNaN(lng)) {
      return { lat, lng };
    }
  }
  
  const regex = /[-+]?[0-9]*\.?[0-9]+/g;
  const matches = clean.replace(/,/g, ".").match(regex);
  if (matches && matches.length >= 2) {
    return { lat: parseFloat(matches[0]), lng: parseFloat(matches[1]) };
  }
  throw new Error("Formato decimal inválido. Use o modelo: -25.298049, -50.637571");
}

function parseDmsInput(text: string): { lat: number; lng: number } {
  const clean = text.trim();
  const dmsRegex = /(\d+)\s*°\s*(\d+)\s*'\s*([\d.]+)\s*"\s*([NnSsWwOoEe])/g;
  const matches = [...clean.matchAll(dmsRegex)];
  
  if (matches.length >= 2) {
    const latMatch = matches[0];
    const lngMatch = matches[1];
    
    const latD = parseInt(latMatch[1]);
    const latM = parseInt(latMatch[2]);
    const latS = parseFloat(latMatch[3]);
    const latH = latMatch[4].toUpperCase();
    
    const lngD = parseInt(lngMatch[1]);
    const lngM = parseInt(lngMatch[2]);
    const lngS = parseFloat(lngMatch[3]);
    const lngH = lngMatch[4].toUpperCase();
    
    const lat = dmsToDecimal(latD, latM, latS, latH);
    const lng = dmsToDecimal(lngD, lngM, lngS, lngH);
    
    return { lat, lng };
  }
  
  const parts = clean.split(/\s+/).map(p => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const lat = parseSingleDmsVal(parts[0]);
    const lng = parseSingleDmsVal(parts[1]);
    if (!isNaN(lat) && !isNaN(lng)) {
      return { lat, lng };
    }
  }
  
  throw new Error("Formato DMS inválido. Use o modelo: 25°17'53.0\"S 50°38'15.3\"W");
}

function formatToDmsString(lat: number, lng: number): string {
  const formatSingle = (val: number, isLat: boolean) => {
    const absVal = Math.abs(val);
    const d = Math.floor(absVal);
    const remMin = (absVal - d) * 60;
    const m = Math.floor(remMin);
    const s = (remMin - m) * 60;
    const sStr = s.toFixed(1);
    const hemisphere = isLat ? (val >= 0 ? "N" : "S") : (val >= 0 ? "E" : "W");
    return `${d}°${m}'${sStr}"${hemisphere}`;
  };
  return `${formatSingle(lat, true)} ${formatSingle(lng, false)}`;
}

function parseUtmInput(text: string): { x: number; y: number } {
  const clean = text.trim();
  const parts = clean.split(/[,\s\t;]+/).map(p => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const x = parseFloat(parts[0].replace(",", "."));
    const y = parseFloat(parts[1].replace(",", "."));
    if (!isNaN(x) && !isNaN(y)) {
      return { x, y };
    }
  }
  throw new Error("Formato UTM inválido. Use o modelo: 536482.80 7201999.02");
}

export default function App() {
  const [activeTab, setActiveTab] = useState<"individual" | "lote">("individual");
  const [inputType, setInputType] = useState<CoordType>("wgs84_dd");
  const [outputType, setOutputType] = useState<CoordType>("utm22s");

  // Individual Form Fields - Using professional single query strings
  const [rawDecimalInput, setRawDecimalInput] = useState("-25.298049, -50.637571");
  const [rawDmsInput, setRawDmsInput] = useState("25°17'53.0\"S 50°38'15.3\"W");
  const [rawUtmInput, setRawUtmInput] = useState("536482.80 7201999.02");

  // Calculated intermediate coordinates in WGS 84 DD for queries
  const [currentWgs84, setCurrentWgs84] = useState<LatLng>({ lat: -25.298049, lng: -50.637571 });

  // Query state
  const [isLoading, setIsLoading] = useState(false);
  const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [isLocating, setIsLocating] = useState(false);

  // Session consultation records for CSV export
  const [sessionRecords, setSessionRecords] = useState<SessionRecord[]>(() => {
    try {
      const saved = sessionStorage.getItem("colocoo_session_records");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [showSessionDetails, setShowSessionDetails] = useState(false);

  // Keep sessionStorage in sync
  useEffect(() => {
    try {
      sessionStorage.setItem("colocoo_session_records", JSON.stringify(sessionRecords));
    } catch {
      // Ignore quota errors
    }
  }, [sessionRecords]);

  // Handle HTML5 Geolocation API high-precision query
  const handleOndeEstou = () => {
    if (!navigator.geolocation) {
      setErrorMessage("Erro: Seu navegador não suporta a API de Geolocalização.");
      return;
    }

    setIsLocating(true);
    setErrorMessage("");

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;

        // Populate decimal input exactly
        setRawDecimalInput(`${lat}, ${lng}`);

        // Update inputs for other formats synchronously
        const dmsStr = formatToDmsString(lat, lng);
        setRawDmsInput(dmsStr);

        try {
          const utmObj = convertWgs84ToUtm22S(lng, lat);
          setRawUtmInput(`${utmObj.x.toFixed(2)} ${utmObj.y.toFixed(2)}`);
        } catch {
          // Keep default if coords are outside UTM zone 22S
        }

        // Set the precise coordinates directly
        setCurrentWgs84({ lat, lng });

        // Auto-select decimal input type to show the loaded data clearly
        setInputType("wgs84_dd");
        setIsLocating(false);
      },
      (error) => {
        setIsLocating(false);
        switch (error.code) {
          case error.PERMISSION_DENIED:
            setErrorMessage("Permissão negada. Ative as permissões de geolocalização no seu navegador e tente novamente.");
            break;
          case error.POSITION_UNAVAILABLE:
            setErrorMessage("Localização indisponível. O dispositivo não conseguiu determinar sua posição precisa.");
            break;
          case error.TIMEOUT:
            setErrorMessage("Tempo limite esgotado. A busca pela sua localização demorou muito.");
            break;
          default:
            setErrorMessage("Ocorreu um erro desconhecido ao acessar sua localização.");
            break;
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0
      }
    );
  };

  // Batch query state
  const [batchRawText, setBatchRawText] = useState("");
  const [batchRecords, setBatchRecords] = useState<BatchRecord[]>([]);
  const [isBatchProcessing, setIsBatchProcessing] = useState(false);
  const [batchFinished, setBatchFinished] = useState(false);
  const [progressPercent, setProgressPercent] = useState(0);

  // Map instance references
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<L.Map | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);

  // Synchronize WGS84 and coordinates live conversion when inputs change
  useEffect(() => {
    try {
      if (inputType === "wgs84_dd" || inputType === "sirgas2000_dd") {
        const parsed = parseDecimalInput(rawDecimalInput);
        if (!isNaN(parsed.lat) && !isNaN(parsed.lng) && parsed.lat >= -90 && parsed.lat <= 90 && parsed.lng >= -180 && parsed.lng <= 180) {
          setCurrentWgs84(parsed);
          setErrorMessage("");
        }
      } else if (inputType === "wgs84_dms" || inputType === "sirgas2000_dms") {
        const parsed = parseDmsInput(rawDmsInput);
        if (!isNaN(parsed.lat) && !isNaN(parsed.lng) && parsed.lat >= -90 && parsed.lat <= 90 && parsed.lng >= -180 && parsed.lng <= 180) {
          setCurrentWgs84(parsed);
          setErrorMessage("");
        }
      } else if (inputType === "utm22s") {
        const parsed = parseUtmInput(rawUtmInput);
        const wgs = convertUtm22SToWgs84(parsed.x, parsed.y);
        if (!isNaN(wgs.lat) && !isNaN(wgs.lng) && wgs.lat >= -90 && wgs.lat <= 90 && wgs.lng >= -180 && wgs.lng <= 180) {
          setCurrentWgs84(wgs);
          setErrorMessage("");
        }
      }
    } catch (err: any) {
      // Don't issue error on type, but can catch it quietly
    }
  }, [inputType, rawDecimalInput, rawDmsInput, rawUtmInput]);

  // Leaflet Map integration effect
  useEffect(() => {
    if (activeTab !== "individual" || !mapRef.current) return;

    // Check if map doesn't exist, build tile view
    if (!mapInstance.current) {
      const map = L.map(mapRef.current, {
        center: [-25.18, -50.60],
        zoom: 13
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap contributors"
      }).addTo(map);

      mapInstance.current = map;
      layersRef.current = L.layerGroup().addTo(map);
    }

    const map = mapInstance.current;
    const layers = layersRef.current;
    if (!map || !layers) return;

    layers.clearLayers();
    const bounds: L.LatLngExpression[] = [];

    // Red dot for coordinate provided
    if (currentWgs84) {
      const pinIcon = L.divIcon({
        html: `<div class="relative flex items-center justify-center">
          <div class="absolute inline-flex h-3 w-3 rounded-full bg-red-400 opacity-75 animate-ping"></div>
          <div class="relative rounded-full h-3.5 w-3.5 bg-red-600 border border-white"></div>
        </div>`,
        className: "custom-leaflet-marker",
        iconSize: [20, 20]
      });

      const uLatLng = L.latLng(currentWgs84.lat, currentWgs84.lng);
      L.marker(uLatLng, { icon: pinIcon })
        .bindPopup(`<b>Ponto Inserido</b><br/>Lat: ${currentWgs84.lat.toFixed(6)}<br/>Lng: ${currentWgs84.lng.toFixed(6)}`)
        .addTo(layers);
      bounds.push(uLatLng);
    }

    // Drawing projection element
    if (queryResult) {
      const pLatLng = L.latLng(queryResult.roadProjPoint.lat, queryResult.roadProjPoint.lng);
      
      const projIcon = L.divIcon({
        html: `<div class="relative rounded-full h-3 w-3 bg-blue-600 border border-white"></div>`,
        className: "custom-leaflet-marker",
        iconSize: [12, 12]
      });

      L.marker(pLatLng, { icon: projIcon })
        .bindPopup(`<b>Projeção na Rodovia</b><br/>Distância até a pista: ${(queryResult.roadDistanceToUser * 1000).toFixed(1)} metros`)
        .addTo(layers);
      
      bounds.push(pLatLng);

      // Connecting dash line
      L.polyline([L.latLng(currentWgs84.lat, currentWgs84.lng), pLatLng], {
        color: "#2563eb",
        weight: 1.5,
        dashArray: "3, 6",
        opacity: 0.8
      }).addTo(layers);

      // Closest Bridge point
      if (queryResult.closestBridge) {
        const bLatLng = L.latLng(queryResult.closestBridge.lat, queryResult.closestBridge.lng);
        
        const bridgeIcon = L.divIcon({
          html: `<div class="flex items-center justify-center w-6 h-6 rounded-lg bg-emerald-600 border border-white text-white text-[10px] font-bold shadow-md shadow-emerald-900/40">
            P
          </div>`,
          className: "custom-leaflet-marker",
          iconSize: [24, 24]
        });

        const pDesc = `
          <div class="text-xs">
            <b>Ponte mais Próxima</b><br/>
            ID: ${queryResult.closestBridge.id}<br/>
            Nome: ${queryResult.closestBridge.name || "N/D"}<br/>
            Lat/Lng: (${queryResult.closestBridge.lat.toFixed(5)}, ${queryResult.closestBridge.lng.toFixed(5)})
          </div>
        `;

        L.marker(bLatLng, { icon: bridgeIcon })
          .bindPopup(pDesc)
          .addTo(layers);
          
        bounds.push(bLatLng);
      }

      // Drawing highway tracing route
      if (queryResult.pathCoords && queryResult.pathCoords.length > 0) {
        const pointsList = queryResult.pathCoords.map(c => L.latLng(c.lat, c.lng));
        L.polyline(pointsList, {
          color: "#059669", // emerald-600
          weight: 4,
          opacity: 0.9,
          lineJoin: "round"
        }).addTo(layers);
      }

      // Buffer Overlay
      if (queryResult.zone?.outerBoundary && queryResult.zone.outerBoundary.length > 0) {
        const polyLatLngs = queryResult.zone.outerBoundary.map(c => L.latLng(c.lat, c.lng));
        L.polygon(polyLatLngs, {
          color: "#d97706", // amber-600
          fillColor: "#f59e0b",
          fillOpacity: 0.12,
          weight: 1.5,
          dashArray: "2, 4"
        }).addTo(layers);
      }
    }

    if (bounds.length > 0) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [40, 40], maxZoom: 16 });
    }
  }, [currentWgs84, queryResult, activeTab]);

  // Handle map resize when loading results
  useEffect(() => {
    if (activeTab === "individual" && mapInstance.current) {
      setTimeout(() => {
        mapInstance.current?.invalidateSize();
      }, 100);
    }
  }, [queryResult, activeTab]);

  // Execute Individual Spatial Lookup
  const handleQuery = async () => {
    setIsLoading(true);
    setErrorMessage("");
    setQueryResult(null);

    // Validate coordinates
    if (isNaN(currentWgs84.lat) || isNaN(currentWgs84.lng) ||
        currentWgs84.lat < -90 || currentWgs84.lat > 90 ||
        currentWgs84.lng < -180 || currentWgs84.lng > 180) {
      setErrorMessage("Erro: Coordenadas calculadas fora dos limites do planeta Terra (Latitude [-90,90], Longitude [-180,180]).");
      setIsLoading(false);
      return;
    }

    try {
      const response = await fetch(`/api/query?lng=${currentWgs84.lng}&lat=${currentWgs84.lat}`);
      if (!response.ok) {
        const errJson = await response.json();
        throw new Error(errJson.error || "Erro desconhecido do servidor.");
      }
      const data: QueryResult = await response.json();
      setQueryResult(data);

      // Append this consultation with all resolved data to session history
      const now = new Date();
      const timestamp = now.toLocaleDateString("pt-BR") + " " + now.toLocaleTimeString("pt-BR");

      let currentInputRaw = "";
      if (inputType === "wgs84_dd" || inputType === "sirgas2000_dd") currentInputRaw = rawDecimalInput;
      else if (inputType === "wgs84_dms" || inputType === "sirgas2000_dms") currentInputRaw = rawDmsInput;
      else if (inputType === "utm22s") currentInputRaw = rawUtmInput;

      let convertedOutStr = "";
      try {
        if (outputType === "wgs84_dd" || outputType === "sirgas2000_dd") {
          convertedOutStr = `${currentWgs84.lat.toFixed(6)}, ${currentWgs84.lng.toFixed(6)}`;
        } else if (outputType === "wgs84_dms" || outputType === "sirgas2000_dms") {
          convertedOutStr = formatToDmsString(currentWgs84.lat, currentWgs84.lng);
        } else if (outputType === "utm22s") {
          const utm = convertWgs84ToUtm22S(currentWgs84.lng, currentWgs84.lat);
          convertedOutStr = `${utm.x.toFixed(2)} ${utm.y.toFixed(2)}`;
        }
      } catch {
        convertedOutStr = "Conversão Falhou";
      }

      const utmObj = convertWgs84ToUtm22S(currentWgs84.lng, currentWgs84.lat);

      const newSessionRecord: SessionRecord = {
        id: `sess-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp,
        queryMode: "Individual",
        inputRaw: currentInputRaw,
        inputType,
        outputType,
        outputCoordStr: convertedOutStr,
        lat: currentWgs84.lat,
        lng: currentWgs84.lng,
        dmsStr: formatToDmsString(currentWgs84.lat, currentWgs84.lng),
        utmX: utmObj.x,
        utmY: utmObj.y,
        status: data.isStrictlyInside ? "Localizado" : "Proximidade",
        rodovia: data.zone?.rodovia || "N/A",
        km: (data.zone?.km || "N/A").toLowerCase(),
        superficie: data.zone?.superficie || "N/A",
        tipoTrecho: data.zone?.tipo_trx || "N/A",
        administracao: data.zone?.administra || "N/A",
        municipio: data.zone?.municipio || "N/A",
        codSnv: data.zone?.cod_snv || "N/A",
        faixaDominio: data.zone?.fd || "N/A",
        nOac: data.zone?.n_oac || "0",
        nConexoes: data.zone?.n_conexoes || "0",
        distanciaPistaM: (data.roadDistanceToUser * 1000).toFixed(1),
        ponteMaisProxima: data.closestBridge ? `${data.closestBridge.id} (${data.closestBridge.name || data.closestBridge.id_n_s_oae || 'OAE'})` : "Não Identificada",
        distanciaPelaRodoviaKm: data.closestBridge ? data.closestBridge.roadDistanceKm.toFixed(3) : "N/A",
        trechoEixo: data.closestBridge?.trecho || "Não Definido"
      };

      setSessionRecords(prev => [...prev, newSessionRecord]);
    } catch (err: any) {
      setErrorMessage(`Falha na consulta espacial: ${err.message || err}`);
    } finally {
      setIsLoading(false);
    }
  };

  // Live Conversion outputs based on currentWgs84
  const getConvertedCoordinates = () => {
    try {
      const wgs84_dd = `${currentWgs84.lat.toFixed(6)}, ${currentWgs84.lng.toFixed(6)}`;
      const wgs84_dms = formatToDmsString(currentWgs84.lat, currentWgs84.lng);
      
      const sg2000_dd = `${currentWgs84.lat.toFixed(6)}, ${currentWgs84.lng.toFixed(6)}`; // numeric representation same
      const sg2000_dms = formatToDmsString(currentWgs84.lat, currentWgs84.lng);
      
      const utmObj = convertWgs84ToUtm22S(currentWgs84.lng, currentWgs84.lat);
      const utm_val = `${utmObj.x.toFixed(2)} ${utmObj.y.toFixed(2)}`;

      return {
        wgs84_dd,
        wgs84_dms,
        sg2000_dd,
        sg2000_dms,
        utm_val,
        utmX: utmObj.x,
        utmY: utmObj.y
      };
    } catch {
      return {
        wgs84_dd: "Invalido",
        wgs84_dms: "Invalido",
        sg2000_dd: "Invalido",
        sg2000_dms: "Invalido",
        utm_val: "Invalido",
        utmX: 0,
        utmY: 0
      };
    }
  };

  const currentConversations = getConvertedCoordinates();

  // Print format selected output
  const renderOutputCoordinate = () => {
    switch (outputType) {
      case "wgs84_dd":
        return currentConversations.wgs84_dd;
      case "wgs84_dms":
        return currentConversations.wgs84_dms;
      case "sirgas2000_dd":
        return currentConversations.sg2000_dd;
      case "sirgas2000_dms":
        return currentConversations.sg2000_dms;
      case "utm22s":
        return currentConversations.utm_val;
    }
  };

  // Helper to parse coordinate lines in batch mode
  const parseBatchInput = () => {
    if (!batchRawText.trim()) return;
    
    const lines = batchRawText.split("\n");
    const parsedRecords: BatchRecord[] = [];

    lines.forEach((line, index) => {
      const cleanLine = line.trim();
      if (!cleanLine) return;

      const coords = extractCoordsFromLine(cleanLine, inputType);
      
      if (coords) {
        parsedRecords.push({
          id: index,
          latitude: coords.lat.toFixed(6),
          longitude: coords.lng.toFixed(6),
          originalInput: cleanLine,
          success: false,
          status: "Pendente"
        });
      } else {
        parsedRecords.push({
          id: index,
          latitude: "",
          longitude: "",
          originalInput: cleanLine,
          success: false,
          status: "Falhou",
          error: "Formato inválido para o tipo de coordenada selecionado."
        });
      }
    });

    setBatchRecords(parsedRecords);
    setBatchFinished(false);
    setProgressPercent(0);
  };

  // Process Batch query using the server's bulk API
  const runBatchQuery = async () => {
    if (batchRecords.length === 0) return;
    setIsBatchProcessing(true);
    setProgressPercent(10);

    const validRecords = batchRecords.filter(r => r.status === "Pendente");
    const pointsToRequest = validRecords.map(r => {
      const lat = parseFloat(r.latitude);
      const lng = parseFloat(r.longitude);

      return {
        id: r.id,
        lat,
        lng,
        originalInput: r.originalInput
      };
    });

    setProgressPercent(30);

    try {
      const response = await fetch("/api/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points: pointsToRequest })
      });

      if (!response.ok) {
        throw new Error("Erro na rota em lote do servidor.");
      }

      const responseData = await response.json();
      const serverResults: any[] = responseData.results || [];
      
      setProgressPercent(80);

      // Map back results
      setBatchRecords(prev => {
        return prev.map(record => {
          const match = serverResults.find(res => res.id === record.id);
          if (match) {
            if (match.success) {
              return {
                ...record,
                success: true,
                status: "Sucesso",
                result: match
              };
            } else {
              return {
                ...record,
                success: false,
                status: "Falhou",
                error: match.error || "Erro ao consultar."
              };
            }
          }
          return record;
        });
      });

      // Append all batch consultations to the sessionRecords history
      const now = new Date();
      const timestamp = now.toLocaleDateString("pt-BR") + " " + now.toLocaleTimeString("pt-BR");
      const newBatchSessionRecords: SessionRecord[] = [];

      serverResults.forEach(res => {
        if (res.success && res.queryPoint) {
          let outCoordStr = "";
          let utmX = 0;
          let utmY = 0;
          try {
            const wLng = res.queryPoint.lng;
            const wLat = res.queryPoint.lat;
            const utm = convertWgs84ToUtm22S(wLng, wLat);
            utmX = utm.x;
            utmY = utm.y;
            if (outputType === "wgs84_dd" || outputType === "sirgas2000_dd") {
              outCoordStr = `${wLat.toFixed(6)}, ${wLng.toFixed(6)}`;
            } else if (outputType === "wgs84_dms" || outputType === "sirgas2000_dms") {
              outCoordStr = formatToDmsString(wLat, wLng);
            } else if (outputType === "utm22s") {
              outCoordStr = `${utm.x.toFixed(2)} ${utm.y.toFixed(2)}`;
            }
          } catch {
            outCoordStr = "Conversão Falhou";
          }

          newBatchSessionRecords.push({
            id: `sess-batch-${Date.now()}-${res.id}-${Math.random().toString(36).substring(2, 5)}`,
            timestamp,
            queryMode: "Lote",
            inputRaw: res.originalInput || "",
            inputType,
            outputType,
            outputCoordStr: outCoordStr,
            lat: res.queryPoint.lat,
            lng: res.queryPoint.lng,
            dmsStr: formatToDmsString(res.queryPoint.lat, res.queryPoint.lng),
            utmX,
            utmY,
            status: res.isStrictlyInside ? "Localizado" : "Proximidade",
            rodovia: res.zone?.rodovia || "N/A",
            km: (res.zone?.km || "N/A").toLowerCase(),
            superficie: res.zone?.superficie || "N/A",
            tipoTrecho: res.zone?.tipo_trx || "N/A",
            administracao: res.zone?.administra || "N/A",
            municipio: res.zone?.municipio || "N/A",
            codSnv: res.zone?.cod_snv || "N/A",
            faixaDominio: res.zone?.fd || "N/A",
            nOac: res.zone?.n_oac || "0",
            nConexoes: res.zone?.n_conexoes || "0",
            distanciaPistaM: res.roadDistanceToUser ? (res.roadDistanceToUser * 1000).toFixed(1) : "0",
            ponteMaisProxima: res.closestBridge ? `${res.closestBridge.id} (${res.closestBridge.name || res.closestBridge.id_n_s_oae || 'OAE'})` : "Não Identificada",
            distanciaPelaRodoviaKm: res.closestBridge ? res.closestBridge.roadDistanceKm.toFixed(3) : "N/A",
            trechoEixo: res.closestBridge?.trecho || "Não Definido"
          });
        }
      });

      if (newBatchSessionRecords.length > 0) {
        setSessionRecords(prev => [...prev, ...newBatchSessionRecords]);
      }

      setBatchFinished(true);
      setProgressPercent(100);
    } catch (err: any) {
      alert(`Falha no processamento em lote: ${err.message || err}`);
    } finally {
      setIsBatchProcessing(false);
    }
  };

  // Helper for displaying friendly coordinate system names with EPSG codes in CSV
  const getCoordTypeName = (type: CoordType): string => {
    switch (type) {
      case "wgs84_dd": return "WGS 84 - Graus Decimais (EPSG:4326)";
      case "wgs84_dms": return "WGS 84 - GMS (EPSG:4326)";
      case "sirgas2000_dd": return "SIRGAS 2000 - Graus Decimais (EPSG:4674)";
      case "sirgas2000_dms": return "SIRGAS 2000 - GMS (EPSG:4674)";
      case "utm22s": return "SIRGAS 2000 / UTM Fuso 22 Sul (EPSG:31982)";
      default: return type;
    }
  };

  // Download complete session data in CSV format with requested schema
  const downloadSessionCSV = () => {
    if (sessionRecords.length === 0) {
      alert("Nenhuma consulta foi realizada nesta sessão ainda.");
      return;
    }

    // Standard RFC-4180 CSV with UTF-8 BOM for Microsoft Excel PT-BR compatibility
    let csvContent = "data:text/csv;charset=utf-8,\uFEFF";
    const headers = [
      "Data_Hora",
      "Modo_Consulta",
      "Entrada_Original",
      "Tipo_Coordenada_Entrada",
      "Coordenada_Saida_Convertida",
      "Tipo_Coordenada_Saída",
      "Status_Localizacao",
      "Rodovia",
      "Quilometro",
      "Superficie",
      "Tipo_Trecho",
      "Administracao",
      "Municipio",
      "Codigo_SNV",
      "Faixa_Dominio",
      "N_OAC_no_km",
      "N_Conexoes_no_km",
      "OAE_Ponte_Mais_Proxima",
      "Distancia_ate_OAE_km"
    ];

    csvContent += headers.join(";") + "\n";

    sessionRecords.forEach(rec => {
      const row = [
        `"${rec.timestamp}"`,
        `"${rec.queryMode}"`,
        `"${(rec.inputRaw || "").replace(/"/g, '""')}"`,
        `"${getCoordTypeName(rec.inputType)}"`,
        `"${(rec.outputCoordStr || '').replace(/"/g, '""')}"`,
        `"${getCoordTypeName(rec.outputType)}"`,
        `"${rec.status}"`,
        `"${(rec.rodovia || 'N/A').replace(/"/g, '""')}"`,
        `"${(rec.km || 'N/A').replace(/"/g, '""')}"`,
        `"${(rec.superficie || 'N/A').replace(/"/g, '""')}"`,
        `"${(rec.tipoTrecho || 'N/A').replace(/"/g, '""')}"`,
        `"${(rec.administracao || 'N/A').replace(/"/g, '""')}"`,
        `"${(rec.municipio || 'N/A').replace(/"/g, '""')}"`,
        `"${(rec.codSnv || 'N/A').replace(/"/g, '""')}"`,
        `"${(rec.faixaDominio || 'N/A').replace(/"/g, '""')}"`,
        `"${rec.nOac || '0'}"`,
        `"${rec.nConexoes || '0'}"`,
        `"${(rec.ponteMaisProxima || 'N/A').replace(/"/g, '""')}"`,
        `"${rec.distanciaPelaRodoviaKm || 'N/A'}"`
      ];
      csvContent += row.join(";") + "\n";
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const timeStr = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `dados_sessao_colocoo_rodovias_${dateStr}_${timeStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const clearSessionRecords = () => {
    if (window.confirm("Deseja realmente limpar todas as consultas salvas nesta sessão?")) {
      setSessionRecords([]);
      try {
        sessionStorage.removeItem("colocoo_session_records");
      } catch {}
    }
  };

  // Download complete CSV of batch query results
  const downloadBatchCSV = () => {
    if (batchRecords.length === 0) return;

    // Header row
    let csvContent = "data:text/csv;charset=utf-8,\uFEFF";
    csvContent += [
      "Input_Original",
      "Coord_Convertida_Saida",
      "Rodovia",
      "Quilometro",
      "Superficie",
      "Tipo_de_Trecho",
      "Administracao",
      "Municipio",
      "Codigo_SNV",
      "Faixa_de_Dominio",
      "N_OAC_no_km",
      "N_Conexoes_no_km",
      "Ponte_mais_proxima",
      "Distancia_pela_rodov_km"
    ].join(";") + "\n";

    batchRecords.forEach(record => {
      if (record.success && record.result) {
        const res = record.result;
        
        // Output conversion based on outputType choice
        let outCoordStr = "";
        try {
          const wLng = res.queryPoint.lng;
          const wLat = res.queryPoint.lat;
          if (outputType === "wgs84_dd" || outputType === "sirgas2000_dd") {
            outCoordStr = `${wLat.toFixed(6)}, ${wLng.toFixed(6)}`;
          } else if (outputType === "wgs84_dms" || outputType === "sirgas2000_dms") {
            outCoordStr = formatToDmsString(wLat, wLng);
          } else if (outputType === "utm22s") {
            const utm = convertWgs84ToUtm22S(wLng, wLat);
            outCoordStr = `${utm.x.toFixed(2)} ${utm.y.toFixed(2)}`;
          }
        } catch {
          outCoordStr = "Conversão Falhou";
        }

        const rodovia = res.zone?.rodovia || "N/A";
        // Force lowercase to ensure 'km' requirement
        const km = (res.zone?.km || "N/A").toLowerCase().replace("km", "km").trim();
        const superficie = res.zone?.superficie || "N/A";
        const tipoTrecho = res.zone?.tipo_trx || "N/A";
        const administra = res.zone?.administra || "N/A";
        const municipio = res.zone?.municipio || "N/A";
        const codSnv = res.zone?.cod_snv || "N/A";
        const fd = res.zone?.fd || "N/A";
        const nOac = res.zone?.n_oac || "0";
        const nConexoes = res.zone?.n_conexoes || "0";
        
        const ponte = res.closestBridge ? `${res.closestBridge.id} (${res.closestBridge.name})` : "Não Identificada";
        const distKm = res.closestBridge ? res.closestBridge.roadDistanceKm.toFixed(3) : "N/A";

        const row = [
          `"${record.originalInput.replace(/"/g, '""')}"`,
          `"${outCoordStr}"`,
          `"${rodovia}"`,
          `"${km}"`,
          `"${superficie}"`,
          `"${tipoTrecho}"`,
          `"${administra}"`,
          `"${municipio}"`,
          `"${codSnv}"`,
          `"${fd}"`,
          `"${nOac}"`,
          `"${nConexoes}"`,
          `"${ponte}"`,
          `"${distKm}"`
        ];
        csvContent += row.join(";") + "\n";
      } else {
        const row = [
          `"${record.originalInput.replace(/"/g, '""')}"`,
          `"Falha: ${record.error || 'Não processado/Dados Inválidos'}"`,
          "N/A", "N/A", "N/A", "N/A", "N/A", "N/A", "N/A", "N/A", "N/A", "N/A", "N/A", "N/A"
        ];
        csvContent += row.join(";") + "\n";
      }
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `consulta_lote_rodovias_${new Date().toISOString().slice(0,10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Quick Preset Importer
  const applyPreset = (lat: string, lng: string) => {
    setInputType("wgs84_dd");
    setRawDecimalInput(`${lat}, ${lng}`);
    setCurrentWgs84({ lat: parseFloat(lat), lng: parseFloat(lng) });
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] text-[#1e293b] font-sans flex flex-col justify-between antialiased">
      {/* Clean Minimalism Header */}
      <header className="bg-white border-b border-slate-200 shadow-xs">
        <div className="max-w-7xl mx-auto px-6 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-center gap-3">
            <img 
              src={logoImg} 
              alt="ColoCoo Rodovia Logo" 
              className="w-10 h-10 object-contain shrink-0" 
              referrerPolicy="no-referrer"
            />
            <div>
              <h1 className="text-[19px] font-extrabold tracking-tight text-slate-900">
                ColoCoo Rodovia
              </h1>
              <p className="text-xs text-slate-500 font-semibold">
                Conversor e Localizador de Coordenadas em Rodovias Federais do Paraná
              </p>
            </div>
          </div>
          
          <div className="flex items-center gap-2.5">
            {sessionRecords.length > 0 && (
              <button
                onClick={downloadSessionCSV}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-xs font-bold transition-all cursor-pointer shadow-2xs"
                title="Clique para baixar o CSV com os dados consultados na sessão"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Sessão ({sessionRecords.length})</span>
              </button>
            )}
            <a 
              href="https://www.google.com/maps/d/edit?mid=1dMFl2J4OgFayf_h0SelrmjDJ5PUyYvs&usp=sharing"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:text-slate-900 hover:bg-slate-100 text-xs font-semibold transition-all"
            >
              <Layers className="w-3.5 h-3.5 text-blue-600" />
              <span>Base My Maps Original</span>
              <ExternalLink className="w-3 h-3 text-slate-400" />
            </a>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-7xl mx-auto px-6 py-6 w-full flex-1">
        
        {/* Navigation Tabs */}
        <div className="flex justify-center mb-6">
          <div className="flex gap-1 bg-slate-100 p-1 rounded-xl max-w-lg w-full">
            <button
              id="individual-tab"
              onClick={() => setActiveTab("individual")}
              className={`flex-1 flex items-center justify-center gap-2 py-2 px-6 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === "individual"
                  ? "bg-white shadow-xs text-blue-600"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-50/60"
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>CONSULTA INDIVIDUAL</span>
            </button>
            <button
              id="batch-tab"
              onClick={() => setActiveTab("lote")}
              className={`flex-1 flex items-center justify-center gap-2 py-2 px-6 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === "lote"
                  ? "bg-white shadow-xs text-blue-600"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-50/60"
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>PROCESSAMENTO EM LOTE</span>
            </button>
          </div>
        </div>
        
        {/* Global Settings & Direct Selectors */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 mb-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-bold text-slate-700 tracking-wider uppercase mb-1.5">
                1. Selecione o Tipo de Coordenada de Entrada
              </label>
              <select
                id="input-type-select"
                value={inputType}
                onChange={(e) => setInputType(e.target.value as CoordType)}
                className="w-full bg-slate-50 border border-slate-200 hover:border-blue-300 rounded-lg py-2.5 px-3 text-sm focus:bg-white focus:outline-hidden transition-all font-semibold text-slate-700 shadow-xs cursor-pointer"
              >
                <option value="wgs84_dd">WGS 84 (EPSG:4326) - Graus Decimais (DD)</option>
                <option value="wgs84_dms">WGS 84 (EPSG:4326) - Graus, Minutos e Segundos (DMS)</option>
                <option value="sirgas2000_dd">SIRGAS 2000 (EPSG:4674) - Graus Decimais (DD)</option>
                <option value="sirgas2000_dms">SIRGAS 2000 (EPSG:4674) - Graus, Minutos e Segundos (DMS)</option>
                <option value="utm22s">SIRGAS 2000 UTM 22 Sul (EPSG:31982)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 tracking-wider uppercase mb-1.5">
                2. Selecione o Tipo de Coordenada de Saída
              </label>
              <select
                id="output-type-select"
                value={outputType}
                onChange={(e) => setOutputType(e.target.value as CoordType)}
                className="w-full bg-slate-50 border border-slate-200 hover:border-blue-300 rounded-lg py-2.5 px-3 text-sm focus:bg-white focus:outline-hidden transition-all font-semibold text-slate-700 shadow-xs cursor-pointer"
              >
                <option value="utm22s">SIRGAS 2000 UTM 22 Sul (EPSG:31982)</option>
                <option value="wgs84_dd">WGS 84 (EPSG:4326) - Graus Decimais (DD)</option>
                <option value="wgs84_dms">WGS 84 (EPSG:4326) - Graus, Minutos e Segundos (DMS)</option>
                <option value="sirgas2000_dd">SIRGAS 2000 (EPSG:4674) - Graus Decimais (DD)</option>
                <option value="sirgas2000_dms">SIRGAS 2000 (EPSG:4674) - Graus, Minutos e Segundos (DMS)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Tab 1: Individual Query */}
        {activeTab === "individual" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            
            {/* Control Panel (4 Cols) */}
            <div className="lg:col-span-5 flex flex-col gap-6">
              
              {/* Coordinate Entry Card */}
              <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400 mb-4 pb-1 border-b border-slate-100">
                  Entrada de Coordenadas
                </h2>

                {/* Dynamic Inputs Form */}
                {inputType === "wgs84_dd" || inputType === "sirgas2000_dd" ? (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">
                        Coordenadas em Graus Decimais (Lat, Lng)
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="raw-decimal-input"
                          type="text"
                          value={rawDecimalInput}
                          onChange={(e) => setRawDecimalInput(e.target.value)}
                          className="flex-1 p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono focus:bg-white focus:outline-hidden text-slate-800 focus:border-blue-300 transition-colors"
                          placeholder="Ex: -25.298049, -50.637571"
                        />
                        <button
                          id="btn-onde-estou-decimal"
                          type="button"
                          onClick={handleOndeEstou}
                          disabled={isLocating}
                          className="px-4 bg-slate-150 hover:bg-slate-200 border border-slate-200 hover:border-slate-300 rounded-lg text-xs font-bold text-slate-700 hover:text-slate-900 transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer shadow-xs disabled:opacity-50 select-none"
                          title="Obter minha localização atual precisa"
                        >
                          {isLocating ? (
                            <>
                              <div className="w-3.5 h-3.5 border-2 border-slate-300 border-t-blue-600 rounded-full animate-spin"></div>
                              <span>Buscando...</span>
                            </>
                          ) : (
                            <>
                              <MapPin className="w-3.5 h-3.5 text-blue-600 animate-pulse" />
                              <span>Onde estou</span>
                            </>
                          )}
                        </button>
                      </div>
                      <span className="block text-[10px] text-slate-400 mt-1">
                        Formato: Latitude, Longitude (ex: -25.298049, -50.637571)
                      </span>
                    </div>
                  </div>
                ) : inputType === "wgs84_dms" || inputType === "sirgas2000_dms" ? (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">
                        Coordenadas em Graus, Minutos e Segundos (GMS)
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="raw-dms-input"
                          type="text"
                          value={rawDmsInput}
                          onChange={(e) => setRawDmsInput(e.target.value)}
                          className="flex-1 p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono focus:bg-white focus:outline-hidden text-slate-800 focus:border-blue-300 transition-colors"
                          placeholder={`Ex: 25°17'53.0"S 50°38'15.3"W`}
                        />
                        <button
                          id="btn-onde-estou-dms"
                          type="button"
                          onClick={handleOndeEstou}
                          disabled={isLocating}
                          className="px-4 bg-slate-150 hover:bg-slate-200 border border-slate-200 hover:border-slate-300 rounded-lg text-xs font-bold text-slate-700 hover:text-slate-900 transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer shadow-xs disabled:opacity-50 select-none"
                          title="Obter minha localização atual precisa"
                        >
                          {isLocating ? (
                            <>
                              <div className="w-3.5 h-3.5 border-2 border-slate-300 border-t-blue-600 rounded-full animate-spin"></div>
                              <span>Buscando...</span>
                            </>
                          ) : (
                            <>
                              <MapPin className="w-3.5 h-3.5 text-blue-600 animate-pulse" />
                              <span>Onde estou</span>
                            </>
                          )}
                        </button>
                      </div>
                      <span className="block text-[10px] text-slate-400 mt-1">
                        Formato: Graus°Minutos'Segundos"Hemisfério (ex: 25°17'53.0"S 50°38'15.3"W)
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">
                        Coordenadas UTM Fuso 22S (Easting Northing)
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="raw-utm-input"
                          type="text"
                          value={rawUtmInput}
                          onChange={(e) => setRawUtmInput(e.target.value)}
                          className="flex-1 p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono focus:bg-white focus:outline-hidden text-slate-800 focus:border-blue-300 transition-colors"
                          placeholder="Ex: 536482.80 7201999.02"
                        />
                        <button
                          id="btn-onde-estou-utm"
                          type="button"
                          onClick={handleOndeEstou}
                          disabled={isLocating}
                          className="px-4 bg-slate-150 hover:bg-slate-200 border border-slate-200 hover:border-slate-300 rounded-lg text-xs font-bold text-slate-700 hover:text-slate-900 transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer shadow-xs disabled:opacity-50 select-none"
                          title="Obter minha localização atual precisa"
                        >
                          {isLocating ? (
                            <>
                              <div className="w-3.5 h-3.5 border-2 border-slate-300 border-t-blue-600 rounded-full animate-spin"></div>
                              <span>Buscando...</span>
                            </>
                          ) : (
                            <>
                              <MapPin className="w-3.5 h-3.5 text-blue-600 animate-pulse" />
                              <span>Onde estou</span>
                            </>
                          )}
                        </button>
                      </div>
                      <span className="block text-[10px] text-slate-400 mt-1">
                        Formato: Easting Northing (ex: 536482.80 7201999.02)
                      </span>
                    </div>
                    <div className="p-3 bg-blue-50/50 border border-blue-100 rounded-xl text-[10px] text-blue-700 font-semibold leading-relaxed">
                      O sistema está configurado estritamente para o Fuso 22 Sul (EPSG: 31982) correspondente ao Sul do Brasil.
                    </div>
                  </div>
                )}

                {/* Live Conversions Info panel */}
                <div className="mt-5 border-t border-slate-100 pt-4 space-y-2.5">
                  <h3 className="text-[10px] uppercase font-black text-slate-400 mb-2 tracking-widest">
                    Conversão Simultânea (Visualização Rápida)
                  </h3>
                  
                  <div className="text-xs space-y-2 font-mono text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-200 shadow-inner">
                    <div className="flex justify-between flex-wrap gap-1">
                      <span className="font-bold text-[10px] text-slate-400 uppercase tracking-wider">WGS 84 Graus Decimais</span>
                      <strong className="text-slate-850">{currentConversations.wgs84_dd}</strong>
                    </div>
                    <div className="flex justify-between flex-wrap gap-1 pt-1.5 border-t border-slate-250/30">
                      <span className="font-bold text-[10px] text-slate-400 uppercase tracking-wider">WGS 84 GMS</span>
                      <strong className="text-slate-850 text-[10px]">{currentConversations.wgs84_dms}</strong>
                    </div>
                    <div className="flex justify-between flex-wrap gap-1 pt-1.5 border-t border-slate-250/30">
                      <span className="font-bold text-[10px] text-slate-400 uppercase tracking-wider">UTM 22 Zona S</span>
                      <strong className="text-blue-600 text-[10px]">{currentConversations.utm_val}</strong>
                    </div>
                  </div>

                  {/* Primary Output Selection Result */}
                  <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 mt-2">
                    <span className="block text-[10px] font-black text-blue-400 uppercase tracking-widest mb-1.5">
                      Coordenadas convertidas
                    </span>
                    <strong className="block text-xs font-mono break-all text-blue-900 leading-normal">
                      {renderOutputCoordinate()}
                    </strong>
                  </div>
                </div>

                {errorMessage && (
                  <div className="mt-4 p-3.5 bg-red-50 border border-red-200 text-red-700 rounded-lg text-xs leading-relaxed flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                {/* Query submission button */}
                <button
                  id="query-btn"
                  onClick={handleQuery}
                  disabled={isLoading}
                  className="w-full py-4 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-sm shadow-lg shadow-blue-100 hover:shadow-blue-200 mt-5 active:scale-95 transition-all duration-200 flex items-center justify-center gap-2 select-none disabled:opacity-50 cursor-pointer"
                >
                  {isLoading ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                      <span>EFETUANDO CONSULTA DE DADOS...</span>
                    </>
                  ) : (
                    <>
                      <MapPin className="w-4 h-4" />
                      <span>Consultar e Analisar</span>
                    </>
                  )}
                </button>

                <div className="mt-4 pt-4 border-t border-slate-150 flex items-center justify-between text-[10px] font-bold text-slate-450 uppercase tracking-tighter">
                  <span>Fonte: SNV-DNIT, 202604A: DNIT, 2026.</span>
                </div>
              </div>

              {/* Presets List Card */}
              <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
                <h3 className="text-sm font-bold uppercase tracking-wider text-slate-400 mb-4 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-slate-400" />
                  <span>Pontos de Exemplo (Presets)</span>
                </h3>
                <div className="space-y-1.5">
                  <button
                    onClick={() => applyPreset("-25.184209", "-50.597126")}
                    className="w-full text-left p-3 rounded-xl border border-slate-100 bg-slate-50 hover:bg-blue-50/40 hover:border-blue-100 hover:text-blue-600 text-xs font-semibold flex justify-between items-center transition-all cursor-pointer group"
                  >
                    <div>
                      <span className="font-extrabold block text-slate-800">BR-153/PR - Imbituva</span>
                      <span className="text-[10px] text-slate-400 font-mono">Lat: -25.184209, Lng: -50.597126</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 transition-all" />
                  </button>
                  <button
                    onClick={() => applyPreset("-25.132890", "-50.589800")}
                    className="w-full text-left p-3 rounded-xl border border-slate-100 bg-slate-50 hover:bg-blue-50/40 hover:border-blue-100 hover:text-blue-600 text-xs font-semibold flex justify-between items-center transition-all cursor-pointer group"
                  >
                    <div>
                      <span className="font-extrabold block text-slate-800">BR-153/PR Segmento km 5</span>
                      <span className="text-[10px] text-slate-400 font-mono">Lat: -25.132890, Lng: -50.589800</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-600 transition-all" />
                  </button>
                </div>
              </div>
            </div>

            {/* Results and Map View (7 Cols) */}
            <div className="lg:col-span-7 flex flex-col gap-6">
              
               {/* If no query has been run yet */}
              {!queryResult && !isLoading && (
                <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center flex flex-col items-center justify-center min-h-[300px] shadow-sm">
                  <div className="w-16 h-16 bg-blue-50 text-blue-500 rounded-full flex items-center justify-center mb-4 border border-blue-100">
                    <Layers className="w-8 h-8" />
                  </div>
                  <h3 className="text-base font-bold text-slate-800">Aguardando Consulta Espacial</h3>
                  <p className="text-xs text-slate-500 max-w-sm mt-1.5 leading-relaxed">
                    Insira as coordenadas no formulário ao lado e clique em <strong>"Consultar e Analisar"</strong> para visualizar os dados rodoviários do My Maps e a localização da ponte mais próxima.
                  </p>
                </div>
              )}

              {/* If query has run, show Attributes and Analysis */}
              {queryResult && (
                <>
                  {/* Spatial Attributes Bento Grid */}
                  <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
                    <div className="flex justify-between items-center mb-6">
                      <h2 className="text-lg font-bold text-slate-800">Dados Espaciais Consultados</h2>
                      <span className={`px-3 py-1 text-[10px] font-bold rounded-full uppercase border ${
                        queryResult.isStrictlyInside 
                          ? "bg-green-100 text-green-700 border-green-200" 
                          : "bg-amber-100 text-amber-700 border-amber-200"
                      }`}>
                        {queryResult.isStrictlyInside ? "Ponto Localizado" : "Mapeado por Proximidade"}
                      </span>
                    </div>

                    {!queryResult.isStrictlyInside && (
                      <div className="p-3.5 bg-amber-50 rounded-xl border border-amber-100 text-amber-800 text-xs mb-5 font-semibold">
                        A coordenada inserida está ligeiramente fora de qualquer polígono cadastrado. Os dados abaixo pertencem ao polígono/segmento de rodovia geograficamente mais próximo (Distância: {(queryResult.roadDistanceToUser * 1000).toFixed(1)}m).
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-y-6 gap-x-8">
                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-slate-400 mb-1">Rodovia</span>
                        <span className="text-sm font-semibold text-slate-850">{queryResult.zone?.rodovia || "N/A"}</span>
                      </div>

                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-slate-400 mb-1">Quilômetro</span>
                        <span className="text-sm font-semibold font-mono text-slate-850">{(queryResult.zone?.km || "N/A").toLowerCase()}</span>
                      </div>

                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-slate-400 mb-1">Superfície</span>
                        <span className="text-sm font-semibold text-slate-850">{queryResult.zone?.superficie || "N/A"}</span>
                      </div>

                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-slate-400 mb-1">Tipo de trecho</span>
                        <span className="text-sm font-semibold text-slate-850">{queryResult.zone?.tipo_trx || "N/A"}</span>
                      </div>

                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-slate-400 mb-1">Administração</span>
                        <span className="text-sm font-semibold text-slate-850">{queryResult.zone?.administra || "N/A"}</span>
                      </div>

                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-slate-400 mb-1">Município(s)</span>
                        <span className="text-sm font-semibold text-slate-850">{queryResult.zone?.municipio || "N/A"}</span>
                      </div>

                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-slate-400 mb-1">Código SNV</span>
                        <span className="text-sm font-semibold text-slate-850 font-mono text-blue-700">{queryResult.zone?.cod_snv || "N/A"}</span>
                      </div>

                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-slate-400 mb-1">Faixa de Domínio</span>
                        <span className="text-sm font-semibold text-slate-850">{queryResult.zone?.fd || "N/A"}</span>
                      </div>

                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-slate-400 mb-1">Nº de OAC no km</span>
                        <span className="text-sm font-semibold text-slate-850 font-mono">{queryResult.zone?.n_oac || "0"} Unidades</span>
                      </div>

                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-slate-400 mb-1">Nº de Conexão(ões) no km</span>
                        <span className="text-sm font-semibold text-slate-850 font-mono">{queryResult.zone?.n_conexoes || "0"} Unidades</span>
                      </div>
                    </div>
                    
                    <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-[10px] font-bold text-slate-450 uppercase tracking-tighter">
                      <span>Fonte: SNV-DNIT, 202604A: DNIT, 2026.</span>
                    </div>
                  </div>

                  {/* Bridge Routing Stats Card */}
                  <div className="bg-blue-50 p-6 rounded-2xl border border-blue-100 flex flex-col relative overflow-hidden mt-6">
                    <div className="flex items-center justify-between mb-4 pb-3 border-b border-blue-200/40">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 bg-blue-600 rounded flex items-center justify-center text-white shrink-0">
                          <Route className="w-4 h-4" />
                        </div>
                        <h2 className="text-sm font-bold text-blue-900 uppercase">Análise de proximidade</h2>
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-blue-500 font-bold uppercase tracking-tighter">
                        <div className="w-2 h-2 rounded-full bg-blue-600 animate-pulse"></div>
                        <span>Coordenada de Saída</span>
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="bg-white/80 p-4 rounded-xl border border-blue-200/50 flex flex-col justify-center items-center text-center">
                        <span className="text-[10px] uppercase font-black text-blue-400 mb-2 tracking-widest">OAE mais próxima</span>
                        <span className="text-base font-bold text-blue-900 leading-snug">{queryResult.closestBridge?.id_n_s_oae || "N/A"}</span>
                      </div>

                      <div className="bg-white/80 p-4 rounded-xl border border-blue-200/50 flex flex-col justify-center items-center text-center">
                        <span className="text-[10px] uppercase font-black text-blue-400 mb-2 tracking-widest">Distância pela rodovia</span>
                        <span className="text-3xl font-black text-blue-600">
                          {queryResult.closestBridge ? Math.round(queryResult.closestBridge.roadDistanceKm * 1000) : "N/A"}{" "}
                          <span className="text-sm font-medium lowercase">m</span>
                        </span>
                        <span className="text-[10px] text-blue-600 mt-1 italic leading-tight">Calculado via traçado SNV</span>
                      </div>
                    </div>
                    <div className="mt-4 pt-4 border-t border-blue-200/50 flex flex-col gap-2">
                      <div className="flex justify-between items-center text-[10px] font-bold text-blue-500 uppercase tracking-tighter">
                        <span>Eixo Geométrico da Rodovia</span>
                        <span className="font-mono text-xs font-bold text-blue-900 break-all">Trecho: {queryResult.closestBridge?.trecho || "Não Definido"}</span>
                      </div>
                      <div className="flex justify-between items-center text-[10px] font-bold text-blue-500 uppercase tracking-tighter pt-1.5 border-t border-blue-200/25">
                        <span>Fonte: SNV-DNIT, 202604A: DNIT, 2026.</span>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Tab 2: Batch Query Form */}
        {activeTab === "lote" && (
          <div className="bg-white rounded-xl shadow-xs border border-slate-200 p-6">
            <h2 className="text-base font-bold text-slate-800 flex items-center gap-2 mb-2">
              <FileSpreadsheet className="text-teal-600 w-5 h-5" />
              <span>Consulta de Coordenadas Geográficas em Lote</span>
            </h2>
            <p className="text-xs text-slate-500 mb-6 leading-relaxed max-w-3xl">
              Cole abaixo sua lista de coordenadas. Use um formato de duas colunas correspondente à sua entrada selecionada (ex: se WGS84 DD selecionado: <code className="bg-slate-100 px-1 py-0.5 rounded text-indigo-700 font-mono">-25.184 -50.597</code>, ou se UTM selecionado: <code className="bg-slate-100 px-1 py-0.5 rounded text-indigo-700 font-mono">540600 7213800</code>). É possível separar as colunas por espaço, vírgula, ponto e vírgula ou tab.
            </p>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              
              {/* Input Area (5 Cols) */}
              <div className="lg:col-span-5 flex flex-col gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider">
                    Lista de Coordenadas (Cole abaixo)
                  </label>
                  <textarea
                    id="batch-raw-text"
                    value={batchRawText}
                    onChange={(e) => setBatchRawText(e.target.value)}
                    className="w-full h-72 bg-slate-50 border border-slate-200 hover:border-slate-300 rounded-xl p-3 text-xs font-mono focus:bg-white focus:outline-hidden text-slate-805 whitespace-pre focus:border-blue-300 transition-colors"
                    placeholder="-25.184209 -50.597126&#10;-25.132890 -50.589800&#10;-25.123565 -50.581200"
                  />
                </div>

                <div className="flex gap-3">
                  <button
                    id="parse-batch-btn"
                    onClick={parseBatchInput}
                    className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-3 rounded-xl text-xs font-bold uppercase transition-all duration-200 shadow-md shadow-blue-100 cursor-pointer text-center"
                  >
                    Mapear Dados
                  </button>
                  <button
                    id="clear-batch-btn"
                    onClick={() => {
                      setBatchRawText("");
                      setBatchRecords([]);
                      setBatchFinished(false);
                    }}
                    className="p-3 bg-rose-50 border border-rose-200 text-rose-600 rounded-xl hover:bg-rose-100 transition-all cursor-pointer"
                    title="Limpar campos"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Status & Preview Area (7 Cols) */}
              <div className="lg:col-span-7 flex flex-col gap-4">
                {batchRecords.length === 0 ? (
                  <div className="border border-dashed border-slate-200 bg-slate-50/50 p-10 rounded-2xl text-center flex flex-col items-center justify-center min-h-[350px]">
                    <Layers className="w-10 h-10 text-slate-305 mb-2" />
                    <span className="text-xs font-bold text-slate-400">Nenhum dado mapeado</span>
                    <p className="text-[11px] text-slate-400 mt-1 max-w-sm">
                      Mapeie sua lista colando-as no painel ao lado e clicando em "Mapear Dados".
                    </p>
                  </div>
                ) : (
                  <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                      <div>
                        <h3 className="font-bold text-slate-800 text-xs uppercase tracking-wider">
                          Mapeamento de Importação ({batchRecords.length} linhas)
                        </h3>
                        <p className="text-[10px] text-slate-400 mt-0.5 uppercase tracking-wider font-bold">
                          Formato de entrada: <span className="text-blue-600">{inputType.toUpperCase()}</span>
                        </p>
                      </div>

                      {/* Primary Download of results */}
                      {batchFinished && (
                        <button
                          id="download-csv-btn"
                          onClick={downloadBatchCSV}
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-green-600 hover:bg-green-705 text-white text-xs font-extrabold shadow-md border border-green-500 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>BAIXAR ARQUIVO CSV</span>
                        </button>
                      )}
                    </div>

                    {/* Progress tracking indicator */}
                    {isBatchProcessing && (
                      <div className="p-4 bg-slate-50 rounded-xl border border-slate-150 space-y-2">
                        <div className="flex justify-between items-center text-xs">
                          <span className="font-bold text-blue-700 animate-pulse">Efetuando consulta espacial em lote...</span>
                          <span className="font-mono font-bold text-slate-650">{progressPercent}%</span>
                        </div>
                        <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                          <div 
                            className="bg-blue-600 h-full rounded-full transition-all duration-305"
                            style={{ width: `${progressPercent}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {!batchFinished && !isBatchProcessing && (
                      <div className="p-5 bg-blue-50 border border-blue-100 rounded-xl text-center space-y-3">
                        <p className="text-xs text-blue-900 font-bold uppercase tracking-wider">
                          Pronto para consultar os dados espaciais no My Maps!
                        </p>
                        <button
                          id="run-batch-query-btn"
                          onClick={runBatchQuery}
                          className="mx-auto bg-blue-600 hover:bg-blue-705 text-white select-none py-3 px-8 rounded-xl text-xs font-extrabold cursor-pointer transition-all uppercase block shadow-md shadow-blue-100 hover:scale-[1.01]"
                        >
                          Efetuar Processamento Geográfico
                        </button>
                      </div>
                    )}

                    {batchFinished && (
                      <div className="p-4 bg-green-50 text-green-800 rounded-xl border border-green-200 text-xs font-semibold flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-green-550 shrink-0" />
                        <span>Espacialização concluída com sucesso! Clique em "Baixar Arquivo CSV" para obter as colunas extraídas do My Maps.</span>
                      </div>
                    )}

                    {/* Preview Table of first 10 rows */}
                    <div className="border border-slate-150 rounded-xl overflow-hidden shrink-0">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-150 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                            <th className="py-3 px-4">Linha</th>
                            <th className="py-3 px-4">Input</th>
                            <th className="py-3 px-4 text-center">Status</th>
                            <th className="py-3 px-4">Rodovia</th>
                            <th className="py-3 px-4">km</th>
                            <th className="py-3 px-4">Código SNV</th>
                            <th className="py-3 px-4">Faixa de Domínio</th>
                            <th className="py-3 px-4">Ponte mais próx.</th>
                            <th className="py-3 px-4 text-right">Dist. Rodovia (m)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {batchRecords.slice(0, 10).map((record, idx) => (
                            <tr key={record.id} className="hover:bg-slate-50/40">
                              <td className="py-3 px-4 font-mono font-bold text-slate-400">{record.id + 1}</td>
                              <td className="py-2.5 px-4 font-mono text-slate-600 text-[11px] truncate max-w-[120px]">{record.originalInput}</td>
                              <td className="py-2.5 px-4 text-center">
                                <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                                  record.status === "Sucesso"
                                    ? "bg-green-50 text-green-700"
                                    : record.status === "Falhou"
                                    ? "bg-rose-50 text-rose-700"
                                    : "bg-slate-100 text-slate-500"
                                }`}>
                                  {record.status}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 font-bold text-slate-800">{record.result?.zone?.rodovia || "N/A"}</td>
                              <td className="py-2.5 px-4 font-mono text-slate-600">{(record.result?.zone?.km || "N/A").toLowerCase()}</td>
                              <td className="py-2.5 px-4 font-mono text-slate-600 truncate max-w-[120px]">{record.result?.zone?.cod_snv || "N/A"}</td>
                              <td className="py-2.5 px-4 font-semibold text-slate-700">{record.result?.zone?.fd || "N/A"}</td>
                              <td className="py-2.5 px-4 font-mono text-[10px] text-slate-500 truncate max-w-[140px]">
                                {record.result?.closestBridge ? `${record.result.closestBridge.id} (${record.result.closestBridge.id_n_s_oae})` : "N/A"}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono font-bold text-indigo-600">
                                {record.result?.closestBridge ? Math.round(record.result.closestBridge.roadDistanceKm * 1000) : "N/A"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {batchRecords.length > 10 && (
                      <span className="block text-center text-[10px] text-slate-400 font-bold uppercase tracking-wider">
                        Mostrando amostra das primeiras 10 linhas. Todas as {batchRecords.length} linhas serão exportadas no download do CSV.
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-150 flex items-center justify-between text-[10px] font-bold text-slate-450 uppercase tracking-tighter">
              <span>Fonte: SNV-DNIT, 202604A: DNIT, 2026.</span>
            </div>
          </div>
        )}

        {/* Session Wide Data & Export Section */}
        <section className="mt-8 bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden transition-all">
          <div className="p-6 md:p-7">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-3">
                <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-150 shrink-0">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-base font-bold text-slate-800 tracking-tight">
                      Dados da Sessão
                    </h2>
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${
                      sessionRecords.length > 0
                        ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                        : "bg-slate-100 text-slate-500 border border-slate-200"
                    }`}>
                      {sessionRecords.length} {sessionRecords.length === 1 ? "consulta registrada" : "consultas registradas"}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 font-medium leading-relaxed">
                    Histórico consolidado com todos os dados espaciais e conversões de todas as consultas efetuadas nesta sessão.
                  </p>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2.5 flex-wrap">
                {sessionRecords.length > 0 && (
                  <>
                    <button
                      id="btn-toggle-session-view"
                      onClick={() => setShowSessionDetails(!showSessionDetails)}
                      className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all cursor-pointer shadow-xs"
                    >
                      {showSessionDetails ? "Ocultar tabela" : `Ver lista (${sessionRecords.length})`}
                    </button>
                    <button
                      id="btn-clear-session-data"
                      onClick={clearSessionRecords}
                      className="p-2.5 rounded-xl border border-rose-200 bg-rose-50/50 hover:bg-rose-100 text-rose-600 text-xs font-bold transition-all cursor-pointer"
                      title="Limpar histórico da sessão"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}

                {/* Requested "Baixar dados da sessão" button */}
                <button
                  id="btn-download-session-csv"
                  onClick={downloadSessionCSV}
                  disabled={sessionRecords.length === 0}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-bold text-xs shadow-xs hover:shadow-md transition-all duration-200 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed select-none"
                >
                  <Download className="w-4 h-4" />
                  <span>Baixar dados da sessão</span>
                </button>
              </div>
            </div>

            {/* Collapsible Session Records Table */}
            {showSessionDetails && sessionRecords.length > 0 && (
              <div className="mt-5 pt-5 border-t border-slate-100">
                <div className="overflow-x-auto rounded-xl border border-slate-200 max-h-80 overflow-y-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 sticky top-0 z-10 text-[11px] uppercase tracking-wider">
                      <tr>
                        <th className="py-2.5 px-3">#</th>
                        <th className="py-2.5 px-3">Data / Hora</th>
                        <th className="py-2.5 px-3">Modo</th>
                        <th className="py-2.5 px-3">Entrada Original</th>
                        <th className="py-2.5 px-3">Tipo Entrada</th>
                        <th className="py-2.5 px-3">Saída Convertida</th>
                        <th className="py-2.5 px-3">Tipo Saída</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3">Rodovia</th>
                        <th className="py-2.5 px-3">km</th>
                        <th className="py-2.5 px-3">Superfície</th>
                        <th className="py-2.5 px-3">Tipo Trecho</th>
                        <th className="py-2.5 px-3">Administração</th>
                        <th className="py-2.5 px-3">Município</th>
                        <th className="py-2.5 px-3">Código SNV</th>
                        <th className="py-2.5 px-3">Faixa Domínio</th>
                        <th className="py-2.5 px-3">OAC</th>
                        <th className="py-2.5 px-3">Conexões</th>
                        <th className="py-2.5 px-3">Ponte / OAE</th>
                        <th className="py-2.5 px-3 text-right">Dist. OAE (km)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {sessionRecords.map((rec, index) => (
                        <tr key={rec.id} className="hover:bg-slate-50/50">
                          <td className="py-2 px-3 font-mono font-bold text-slate-400">{index + 1}</td>
                          <td className="py-2 px-3 font-mono text-slate-500 text-[11px] whitespace-nowrap">{rec.timestamp}</td>
                          <td className="py-2 px-3 font-semibold text-slate-600">{rec.queryMode}</td>
                          <td className="py-2 px-3 font-mono text-slate-700 text-[11px] truncate max-w-[130px]" title={rec.inputRaw}>
                            {rec.inputRaw || `${rec.lat.toFixed(5)}, ${rec.lng.toFixed(5)}`}
                          </td>
                          <td className="py-2 px-3 text-slate-600 text-[11px] whitespace-nowrap">{getCoordTypeName(rec.inputType)}</td>
                          <td className="py-2 px-3 font-mono text-slate-800 text-[11px] font-medium whitespace-nowrap">{rec.outputCoordStr}</td>
                          <td className="py-2 px-3 text-slate-600 text-[11px] whitespace-nowrap">{getCoordTypeName(rec.outputType)}</td>
                          <td className="py-2 px-3">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              rec.status === "Localizado"
                                ? "bg-emerald-50 text-emerald-700"
                                : rec.status === "Proximidade"
                                ? "bg-amber-50 text-amber-700"
                                : "bg-slate-100 text-slate-500"
                            }`}>
                              {rec.status}
                            </span>
                          </td>
                          <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">{rec.rodovia}</td>
                          <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{rec.km}</td>
                          <td className="py-2 px-3 text-slate-600 text-[11px] whitespace-nowrap">{rec.superficie}</td>
                          <td className="py-2 px-3 text-slate-600 text-[11px] whitespace-nowrap">{rec.tipoTrecho}</td>
                          <td className="py-2 px-3 text-slate-600 text-[11px] whitespace-nowrap">{rec.administracao}</td>
                          <td className="py-2 px-3 font-semibold text-slate-700 truncate max-w-[110px]" title={rec.municipio}>{rec.municipio}</td>
                          <td className="py-2 px-3 font-mono text-slate-600 truncate max-w-[120px]">{rec.codSnv}</td>
                          <td className="py-2 px-3 text-slate-600 text-[11px] whitespace-nowrap">{rec.faixaDominio}</td>
                          <td className="py-2 px-3 text-slate-600 font-mono text-center">{rec.nOac}</td>
                          <td className="py-2 px-3 text-slate-600 font-mono text-center">{rec.nConexoes}</td>
                          <td className="py-2 px-3 font-mono text-[10px] text-slate-600 truncate max-w-[140px]" title={rec.ponteMaisProxima}>
                            {rec.ponteMaisProxima}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-bold text-indigo-600 whitespace-nowrap">
                            {rec.distanciaPelaRodoviaKm}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </section>

      </main>
    </div>
  );
}

function LeafletMap({
  userPoint,
  projPoint,
  bridgePoint,
  roadPath,
  zoneBoundary
}: {
  userPoint: LatLng | null;
  projPoint: LatLng | null;
  bridgePoint: LatLng | null;
  roadPath: LatLng[];
  zoneBoundary: LatLng[] | null;
}) {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<L.Map | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!mapRef.current) return;
    
    // Initialize map if not exists
    if (!mapInstance.current) {
      mapInstance.current = L.map(mapRef.current, {
        center: [-25.18, -50.60],
        zoom: 13,
        zoomControl: true
      });
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap contributors"
      }).addTo(mapInstance.current);
      
      layersRef.current = L.layerGroup().addTo(mapInstance.current);
    }

    const layers = layersRef.current;
    if (!layers || !mapInstance.current) return;

    layers.clearLayers();

    const bounds: L.LatLngExpression[] = [];

    // Draw user map markers
    if (userPoint) {
      const uLatLng = L.latLng(userPoint.lat, userPoint.lng);
      L.marker(uLatLng, {
        icon: L.divIcon({
          className: "custom-pin",
          html: '<div class="w-4 h-4 bg-red-650 rounded-full border border-white shadow-md"></div>',
          iconSize: [16, 16]
        })
      }).bindPopup("<b>Coordenada Entrada</b>").addTo(layers);
      bounds.push(uLatLng);
    }

    if (projPoint) {
      const pLatLng = L.latLng(projPoint.lat, projPoint.lng);
      L.marker(pLatLng, {
        icon: L.divIcon({
          className: "custom-pin-proj",
          html: '<div class="w-4 h-4 bg-blue-650 rounded-full border border-white shadow-md"></div>',
          iconSize: [16, 16]
        })
      }).bindPopup("<b>Projeção na Rodovia</b>").addTo(layers);
      bounds.push(pLatLng);

      if (userPoint) {
        L.polyline([L.latLng(userPoint.lat, userPoint.lng), pLatLng], {
          color: "blue",
          dashArray: "4, 6",
          weight: 2
        }).addTo(layers);
      }
    }

    if (bridgePoint) {
      const bLatLng = L.latLng(bridgePoint.lat, bridgePoint.lng);
      L.marker(bLatLng, {
        icon: L.divIcon({
          className: "custom-pin-bridge",
          html: '<div class="w-6 h-6 bg-emerald-700 border border-white shadow-md flex items-center justify-center text-white text-[10px] rounded-lg font-extrabold leading-none">P</div>',
          iconSize: [24, 24]
        })
      }).bindPopup("<b>Ponte mais Próxima</b>").addTo(layers);
      bounds.push(bLatLng);
    }

    if (roadPath && roadPath.length > 0) {
      const routeLine = roadPath.map(p => L.latLng(p.lat, p.lng));
      L.polyline(routeLine, {
        color: "#10b981", // emerald-500
        weight: 5,
        opacity: 0.85
      }).addTo(layers);
    }

    if (zoneBoundary && zoneBoundary.length > 0) {
      const polyLatLngs = zoneBoundary.map(p => L.latLng(p.lat, p.lng));
      L.polygon(polyLatLngs, {
        color: "#f59e0b", // amber-500
        fillColor: "#f59e0b",
        fillOpacity: 0.15,
        weight: 2
      }).addTo(layers);
    }

    if (bounds.length > 0) {
      mapInstance.current.fitBounds(L.latLngBounds(bounds), { padding: [50, 50] });
    }
  }, [userPoint, projPoint, bridgePoint, roadPath, zoneBoundary]);

  return <div ref={mapRef} style={{ height: "100%", width: "105%" }} className="w-full h-full rounded-xl overflow-hidden shadow-inner border border-slate-200" />;
}
