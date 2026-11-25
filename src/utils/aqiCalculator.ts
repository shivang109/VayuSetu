import { AqiCategoryInfo } from '../types/domain';
import { findDistrictByName } from '../data/indiaDistricts';

// Synchronized verbatim with firebase-blueprint.json constraints
export const BLUEPRINT_LIMITS = {
  NAME_MAX: 80,
  CITY_MAX: 80,
  PROFILE_IMAGE_MAX: 500,
  COMMUNITY_NAME_MIN: 2,
  COMMUNITY_NAME_MAX: 80,
  INVITE_CODE_MIN: 6,
  INVITE_CODE_MAX: 16,
  INVITE_CODE_REGEX: /^[A-Z0-9]+$/,
  ID_REGEX: /^[a-zA-Z0-9_\-]+$/,
  MAX_GROUP_MEMBERS: 25,
  REPORT_DESC_MIN: 3,
  REPORT_DESC_MAX: 300,
  LOCATION_NAME_MAX: 120,
} as const;

export const INDIAN_CITIES = [
  // National Capital Territory & NCR
  { name: 'New Delhi', state: 'Delhi', lat: 28.6139, lng: 77.209 },
  { name: 'Noida', state: 'Uttar Pradesh', lat: 28.5355, lng: 77.391 },
  { name: 'Gurugram', state: 'Haryana', lat: 28.4595, lng: 77.0266 },
  { name: 'Ghaziabad', state: 'Uttar Pradesh', lat: 28.6692, lng: 77.4538 },
  { name: 'Faridabad', state: 'Haryana', lat: 28.4089, lng: 77.3178 },
  // Major Metros & Tech Hubs
  { name: 'Mumbai', state: 'Maharashtra', lat: 19.076, lng: 72.8777 },
  { name: 'Bengaluru', state: 'Karnataka', lat: 12.9716, lng: 77.5946 },
  { name: 'Kolkata', state: 'West Bengal', lat: 22.5726, lng: 88.3639 },
  { name: 'Chennai', state: 'Tamil Nadu', lat: 13.0827, lng: 80.2707 },
  { name: 'Hyderabad', state: 'Telangana', lat: 17.385, lng: 78.4867 },
  { name: 'Pune', state: 'Maharashtra', lat: 18.5204, lng: 73.8567 },
  { name: 'Ahmedabad', state: 'Gujarat', lat: 23.0225, lng: 72.5714 },
  // North & Central
  { name: 'Lucknow', state: 'Uttar Pradesh', lat: 26.8467, lng: 80.9462 },
  { name: 'Kanpur', state: 'Uttar Pradesh', lat: 26.4499, lng: 80.3319 },
  { name: 'Agra', state: 'Uttar Pradesh', lat: 27.1767, lng: 78.0081 },
  { name: 'Varanasi', state: 'Uttar Pradesh', lat: 25.3176, lng: 82.9739 },
  { name: 'Prayagraj', state: 'Uttar Pradesh', lat: 25.4358, lng: 81.8463 },
  { name: 'Meerut', state: 'Uttar Pradesh', lat: 28.9845, lng: 77.7064 },
  { name: 'Jaipur', state: 'Rajasthan', lat: 26.9124, lng: 75.7873 },
  { name: 'Jodhpur', state: 'Rajasthan', lat: 26.2389, lng: 73.0243 },
  { name: 'Udaipur', state: 'Rajasthan', lat: 24.5854, lng: 73.7125 },
  { name: 'Kota', state: 'Rajasthan', lat: 25.2138, lng: 75.8648 },
  { name: 'Chandigarh', state: 'Chandigarh', lat: 30.7333, lng: 76.7794 },
  { name: 'Amritsar', state: 'Punjab', lat: 31.634, lng: 74.8723 },
  { name: 'Ludhiana', state: 'Punjab', lat: 30.901, lng: 75.8573 },
  { name: 'Shimla', state: 'Himachal Pradesh', lat: 31.1048, lng: 77.1734 },
  { name: 'Dharamshala', state: 'Himachal Pradesh', lat: 32.219, lng: 76.3234 },
  { name: 'Dehradun', state: 'Uttarakhand', lat: 30.3165, lng: 78.0322 },
  { name: 'Haridwar', state: 'Uttarakhand', lat: 29.9457, lng: 78.1642 },
  { name: 'Srinagar', state: 'Jammu and Kashmir', lat: 34.0837, lng: 74.7973 },
  { name: 'Jammu', state: 'Jammu and Kashmir', lat: 32.7266, lng: 74.857 },
  { name: 'Leh', state: 'Ladakh', lat: 34.1526, lng: 77.5771 },
  { name: 'Bhopal', state: 'Madhya Pradesh', lat: 23.2599, lng: 77.4126 },
  { name: 'Indore', state: 'Madhya Pradesh', lat: 22.7196, lng: 75.8577 },
  { name: 'Gwalior', state: 'Madhya Pradesh', lat: 26.2183, lng: 78.1828 },
  { name: 'Jabalpur', state: 'Madhya Pradesh', lat: 23.1815, lng: 79.9864 },
  { name: 'Raipur', state: 'Chhattisgarh', lat: 21.2514, lng: 81.6296 },
  // East & North-East
  { name: 'Patna', state: 'Bihar', lat: 25.5941, lng: 85.1376 },
  { name: 'Gaya', state: 'Bihar', lat: 24.7914, lng: 85.0002 },
  { name: 'Ranchi', state: 'Jharkhand', lat: 23.3441, lng: 85.3096 },
  { name: 'Jamshedpur', state: 'Jharkhand', lat: 22.8046, lng: 86.2029 },
  { name: 'Bhubaneswar', state: 'Odisha', lat: 20.2961, lng: 85.8245 },
  { name: 'Cuttack', state: 'Odisha', lat: 20.4625, lng: 85.883 },
  { name: 'Guwahati', state: 'Assam', lat: 26.1445, lng: 91.7362 },
  { name: 'Silchar', state: 'Assam', lat: 24.8333, lng: 92.7789 },
  { name: 'Shillong', state: 'Meghalaya', lat: 25.5788, lng: 91.8933 },
  { name: 'Imphal', state: 'Manipur', lat: 24.817, lng: 93.9368 },
  { name: 'Aizawl', state: 'Mizoram', lat: 23.7271, lng: 92.7176 },
  { name: 'Kohima', state: 'Nagaland', lat: 25.6751, lng: 94.1086 },
  { name: 'Dimapur', state: 'Nagaland', lat: 25.909, lng: 93.7266 },
  { name: 'Agartala', state: 'Tripura', lat: 23.8315, lng: 91.2868 },
  { name: 'Itanagar', state: 'Arunachal Pradesh', lat: 27.0844, lng: 93.6053 },
  { name: 'Gangtok', state: 'Sikkim', lat: 27.3389, lng: 88.6065 },
  // West
  { name: 'Surat', state: 'Gujarat', lat: 21.1702, lng: 72.8311 },
  { name: 'Vadodara', state: 'Gujarat', lat: 22.3072, lng: 73.1812 },
  { name: 'Rajkot', state: 'Gujarat', lat: 22.3039, lng: 70.8022 },
  { name: 'Nagpur', state: 'Maharashtra', lat: 21.1458, lng: 79.0882 },
  { name: 'Nashik', state: 'Maharashtra', lat: 19.9975, lng: 73.7898 },
  { name: 'Aurangabad (Chhatrapati Sambhajinagar)', state: 'Maharashtra', lat: 19.8762, lng: 75.3433 },
  { name: 'Panaji', state: 'Goa', lat: 15.4909, lng: 73.8278 },
  // South
  { name: 'Visakhapatnam', state: 'Andhra Pradesh', lat: 17.6868, lng: 83.2185 },
  { name: 'Vijayawada', state: 'Andhra Pradesh', lat: 16.5062, lng: 80.648 },
  { name: 'Amaravati', state: 'Andhra Pradesh', lat: 16.5131, lng: 80.5165 },
  { name: 'Tirupati', state: 'Andhra Pradesh', lat: 13.6288, lng: 79.4192 },
  { name: 'Warangal', state: 'Telangana', lat: 17.9784, lng: 79.5941 },
  { name: 'Mysuru', state: 'Karnataka', lat: 12.2958, lng: 76.6394 },
  { name: 'Mangaluru', state: 'Karnataka', lat: 12.9141, lng: 74.856 },
  { name: 'Hubballi-Dharwad', state: 'Karnataka', lat: 15.3647, lng: 75.124 },
  { name: 'Coimbatore', state: 'Tamil Nadu', lat: 11.0168, lng: 76.9558 },
  { name: 'Madurai', state: 'Tamil Nadu', lat: 9.9252, lng: 78.1198 },
  { name: 'Tiruchirappalli', state: 'Tamil Nadu', lat: 10.7905, lng: 78.7047 },
  { name: 'Salem', state: 'Tamil Nadu', lat: 11.6643, lng: 78.146 },
  { name: 'Kochi', state: 'Kerala', lat: 9.9312, lng: 76.2673 },
  { name: 'Thiruvananthapuram', state: 'Kerala', lat: 8.5241, lng: 76.9366 },
  { name: 'Kozhikode', state: 'Kerala', lat: 11.2588, lng: 75.7804 },
  // Union Territories & Island/Coastal Capitals
  { name: 'Port Blair', state: 'Andaman and Nicobar Islands', lat: 11.6234, lng: 92.7265 },
  { name: 'Kavaratti', state: 'Lakshadweep', lat: 10.5667, lng: 72.6417 },
  { name: 'Puducherry', state: 'Puducherry', lat: 11.9416, lng: 79.8083 },
  { name: 'Daman', state: 'Dadra and Nagar Haveli and Daman and Diu', lat: 20.3974, lng: 72.8328 },
  { name: 'Silvassa', state: 'Dadra and Nagar Haveli and Daman and Diu', lat: 20.2763, lng: 73.0083 },
] as const;

// Backward compatibility alias
export const NORTHERN_INDIA_CITIES = INDIAN_CITIES;

export function getCityCoordinates(cityName: string): { lat: number; lng: number } {
  const trimmed = cityName.trim();
  const found = INDIAN_CITIES.find(
    (c) => c.name.toLowerCase() === trimmed.toLowerCase()
  );
  if (found) {
    return { lat: found.lat, lng: found.lng };
  }

  // Check state/district if in "District, State" or pure district name format
  const districtCandidate = trimmed.includes(',') ? trimmed.split(',')[0].trim() : trimmed;
  const match = findDistrictByName(districtCandidate);
  if (match) {
    return { lat: match.district.lat, lng: match.district.lng };
  }

  return { lat: 28.6139, lng: 77.209 };
}

function categorizeUsEpa(aqi: number): AqiCategoryInfo {
  if (aqi <= 50) {
    return {
      label: 'Good',
      rangeLabel: '0–50',
      scaleName: 'US EPA AQI',
      textColor: '#66836B',
      bgTint: '#A3B1A020',
      borderColor: '#A3B1A0',
      markerBg: '#66836B',
      summary: 'Air quality is satisfactory under the US EPA scale and poses little or no health risk.',
      precautions: [
        'Normal outdoor activity and household ventilation are safe.',
        'Monitor evening inversion conditions if temperatures drop sharply.',
      ],
    };
  }
  if (aqi <= 100) {
    return {
      label: 'Moderate',
      rangeLabel: '51–100',
      scaleName: 'US EPA AQI',
      textColor: '#839880',
      bgTint: '#A3B1A025',
      borderColor: '#A3B1A0',
      markerBg: '#839880',
      summary: 'Acceptable under US EPA standards; unusually sensitive individuals may notice mild respiratory irritation.',
      precautions: [
        'Sensitive individuals should pace prolonged outdoor exertion.',
        'Prefer afternoon hours for outdoor walks when dispersion improves.',
      ],
    };
  }
  if (aqi <= 150) {
    return {
      label: 'Unhealthy for Sensitive Groups',
      rangeLabel: '101–150',
      scaleName: 'US EPA AQI',
      textColor: '#C18B4A',
      bgTint: '#C18B4A18',
      borderColor: '#C18B4A60',
      markerBg: '#C18B4A',
      summary: 'Elevated particulate load on the US EPA scale. Children, older adults, and respiratory patients may be affected.',
      precautions: [
        'Children, older adults, and people with asthma should reduce prolonged outdoor exertion.',
        'Keep vehicle ventilation on recirculate mode near busy corridors.',
      ],
    };
  }
  if (aqi <= 200) {
    return {
      label: 'Unhealthy',
      rangeLabel: '151–200',
      scaleName: 'US EPA AQI',
      textColor: '#9E5835',
      bgTint: '#C18B4A26',
      borderColor: '#C18B4A',
      markerBg: '#B56B3D',
      summary: 'Everyone may begin to experience health effects on the US EPA scale; sensitive groups face sharper discomfort.',
      precautions: [
        'Wear a well-fitted N95 / FFP2 respirator outdoors.',
        'Move strenuous exercise indoors and run HEPA air purification if available.',
      ],
    };
  }
  if (aqi <= 300) {
    return {
      label: 'Very Unhealthy',
      rangeLabel: '201–300',
      scaleName: 'US EPA AQI',
      textColor: '#642D3D',
      bgTint: '#642D3D15',
      borderColor: '#642D3D70',
      markerBg: '#642D3D',
      summary: 'Health alert on the US EPA scale. Elevated risk of respiratory symptoms across all age groups.',
      precautions: [
        'Avoid non-essential outdoor exertion and keep windows sealed during morning/night smog.',
        'Use certified N95/N99 masks for unavoidable outdoor travel.',
      ],
    };
  }
  return {
    label: 'Hazardous',
    rangeLabel: '301+',
    scaleName: 'US EPA AQI',
    textColor: '#B63838',
    bgTint: '#B6383818',
    borderColor: '#B63838',
    markerBg: '#B63838',
    summary: 'Emergency health warning on the US EPA scale. Severe risk of respiratory distress.',
    precautions: [
      'Remain indoors with windows sealed and air filtration active.',
      'Check in on elderly family members and children via your safety circle.',
    ],
  };
}

function categorizeEaqi(aqi: number): AqiCategoryInfo {
  if (aqi <= 20) {
    return {
      label: 'Good',
      rangeLabel: '0–20',
      scaleName: 'European AQI',
      textColor: '#66836B',
      bgTint: '#A3B1A020',
      borderColor: '#A3B1A0',
      markerBg: '#66836B',
      summary: 'Good air quality on the European AQI scale.',
      precautions: ['Normal outdoor activities are safe.'],
    };
  }
  if (aqi <= 40) {
    return {
      label: 'Fair',
      rangeLabel: '21–40',
      scaleName: 'European AQI',
      textColor: '#839880',
      bgTint: '#A3B1A025',
      borderColor: '#A3B1A0',
      markerBg: '#839880',
      summary: 'Fair air quality on the European AQI scale.',
      precautions: ['Normal outdoor activities are generally safe; sensitive individuals monitor symptoms.'],
    };
  }
  if (aqi <= 60) {
    return {
      label: 'Moderate',
      rangeLabel: '41–60',
      scaleName: 'European AQI',
      textColor: '#C18B4A',
      bgTint: '#C18B4A18',
      borderColor: '#C18B4A60',
      markerBg: '#C18B4A',
      summary: 'Moderate pollution on the European AQI scale.',
      precautions: ['Reduce prolonged intense exertion outdoors if you have respiratory conditions.'],
    };
  }
  if (aqi <= 80) {
    return {
      label: 'Poor',
      rangeLabel: '61–80',
      scaleName: 'European AQI',
      textColor: '#9E5835',
      bgTint: '#C18B4A26',
      borderColor: '#C18B4A',
      markerBg: '#B56B3D',
      summary: 'Poor air quality on the European AQI scale.',
      precautions: ['Sensitive groups should stay indoors; wear N95/FFP2 protection outdoors.'],
    };
  }
  if (aqi <= 100) {
    return {
      label: 'Very Poor',
      rangeLabel: '81–100',
      scaleName: 'European AQI',
      textColor: '#642D3D',
      bgTint: '#642D3D15',
      borderColor: '#642D3D70',
      markerBg: '#642D3D',
      summary: 'Very poor air quality on the European AQI scale.',
      precautions: ['Limit outdoor exposure and keep indoor spaces sealed with air filtration.'],
    };
  }
  return {
    label: 'Extremely Poor',
    rangeLabel: '101+',
    scaleName: 'European AQI',
    textColor: '#B63838',
    bgTint: '#B6383818',
    borderColor: '#B63838',
    markerBg: '#B63838',
    summary: 'Extremely poor air quality on the European AQI scale.',
    precautions: ['Avoid outdoor activities and monitor vulnerable household members closely.'],
  };
}

function categorizeUaqi(aqi: number): AqiCategoryInfo {
  // Google Universal AQI runs 0 (poor) to 100 (excellent)
  if (aqi >= 80) {
    return {
      label: 'Excellent',
      rangeLabel: '80–100',
      scaleName: 'Universal AQI',
      textColor: '#66836B',
      bgTint: '#A3B1A020',
      borderColor: '#A3B1A0',
      markerBg: '#66836B',
      summary: 'Clean air on the Universal AQI scale (higher values represent cleaner air).',
      precautions: ['Normal outdoor exercise and household ventilation are safe.'],
    };
  }
  if (aqi >= 60) {
    return {
      label: 'Good',
      rangeLabel: '60–79',
      scaleName: 'Universal AQI',
      textColor: '#839880',
      bgTint: '#A3B1A025',
      borderColor: '#A3B1A0',
      markerBg: '#839880',
      summary: 'Generally good air quality on the Universal AQI scale.',
      precautions: ['Outdoor activities are safe for most residents.'],
    };
  }
  if (aqi >= 40) {
    return {
      label: 'Moderate',
      rangeLabel: '40–59',
      scaleName: 'Universal AQI',
      textColor: '#C18B4A',
      bgTint: '#C18B4A18',
      borderColor: '#C18B4A60',
      markerBg: '#C18B4A',
      summary: 'Moderate particulate presence on the Universal AQI scale.',
      precautions: ['Sensitive groups should reduce heavy outdoor exertion.'],
    };
  }
  if (aqi >= 20) {
    return {
      label: 'Low',
      rangeLabel: '20–39',
      scaleName: 'Universal AQI',
      textColor: '#9E5835',
      bgTint: '#C18B4A26',
      borderColor: '#C18B4A',
      markerBg: '#B56B3D',
      summary: 'Low air quality rating on the Universal AQI scale.',
      precautions: ['Wear an N95 mask outdoors and limit prolonged outdoor exposure.'],
    };
  }
  return {
    label: 'Poor',
    rangeLabel: '0–19',
    scaleName: 'Universal AQI',
    textColor: '#B63838',
    bgTint: '#B6383818',
    borderColor: '#B63838',
    markerBg: '#B63838',
    summary: 'Severe pollution level on the Universal AQI scale.',
    precautions: ['Stay indoors with windows closed and use indoor air purification if available.'],
  };
}

export function categorizeAqi(aqi: number | null, indexCode?: string): AqiCategoryInfo {
  if (aqi === null || !Number.isFinite(aqi)) {
    return {
      label: 'Unavailable',
      rangeLabel: '--',
      scaleName: 'Unavailable',
      textColor: '#85877F',
      bgTint: '#FAF7F0',
      borderColor: '#DED7CA',
      markerBg: '#85877F',
      summary: 'Air quality data currently unavailable for this location.',
      precautions: [
        'Retry fetching readings or inspect another coordinate on the map.',
        'Keep windows closed during early morning winter temperature inversions.',
      ],
    };
  }

  const normalizedCode = (indexCode || 'ind_cpcb').toLowerCase();
  if (normalizedCode === 'usa_epa' || normalizedCode === 'us_aqi') {
    return categorizeUsEpa(aqi);
  }
  if (normalizedCode === 'eaqi') {
    return categorizeEaqi(aqi);
  }
  if (normalizedCode === 'uaqi') {
    return categorizeUaqi(aqi);
  }

  // India National CPCB AQI (ind_cpcb)
  if (aqi <= 50) {
    return {
      label: 'Good',
      rangeLabel: '0–50',
      scaleName: 'India CPCB AQI',
      textColor: '#66836B',
      bgTint: '#A3B1A020',
      borderColor: '#A3B1A0',
      markerBg: '#66836B',
      summary: 'Minimal impact on the India CPCB scale. Air quality is clean and safe for outdoor family activities.',
      precautions: [
        'Normal outdoor exercise and ventilation are safe.',
        'Good window to ventilate indoor living spaces before evening chill sets in.',
      ],
    };
  }

  if (aqi <= 100) {
    return {
      label: 'Satisfactory',
      rangeLabel: '51–100',
      scaleName: 'India CPCB AQI',
      textColor: '#66836B',
      bgTint: '#A3B1A025',
      borderColor: '#A3B1A0',
      markerBg: '#839880',
      summary: 'Acceptable under India CPCB standards; minor breathing discomfort possible for unusually sensitive people.',
      precautions: [
        'Sensitive individuals (asthma, elderly) should monitor symptoms during brisk exertion.',
        'Prefer mid-afternoon hours for outdoor walks when dispersion is highest.',
      ],
    };
  }

  if (aqi <= 200) {
    return {
      label: 'Moderate',
      rangeLabel: '101–200',
      scaleName: 'India CPCB AQI',
      textColor: '#C18B4A',
      bgTint: '#C18B4A18',
      borderColor: '#C18B4A60',
      markerBg: '#C18B4A',
      summary: 'Noticeable particulate load on the India CPCB scale. Breathing discomfort for people with asthma, heart disease, or children.',
      precautions: [
        'Children, older adults, and respiratory patients should reduce prolonged outdoor exertion.',
        'Keep car ventilation on recirculate mode on arterial corridors.',
        'Avoid morning jogging near high-traffic roads.',
      ],
    };
  }

  if (aqi <= 300) {
    return {
      label: 'Poor',
      rangeLabel: '201–300',
      scaleName: 'India CPCB AQI',
      textColor: '#9E5835',
      bgTint: '#C18B4A26',
      borderColor: '#C18B4A',
      markerBg: '#B56B3D',
      summary: 'Winter smog accumulation (India CPCB Poor). Prolonged exposure causes breathing discomfort across most people.',
      precautions: [
        'Wear a well-fitted N95 / FFP2 respirator outdoors.',
        'Run indoor HEPA air purifiers in bedrooms and living areas.',
        'Keep windows and balcony doors sealed during early morning and late evening hours.',
      ],
    };
  }

  if (aqi <= 400) {
    return {
      label: 'Very Poor',
      rangeLabel: '301–400',
      scaleName: 'India CPCB AQI',
      textColor: '#642D3D',
      bgTint: '#642D3D15',
      borderColor: '#642D3D70',
      markerBg: '#642D3D',
      summary: 'Severe winter haze (India CPCB Very Poor). Risk of acute respiratory illness on prolonged exposure.',
      precautions: [
        'Avoid all non-essential outdoor activity, especially for children and elderly family members.',
        'Use certified N95/N99 masks for any unavoidable commute.',
        'Wet-mop indoor floors instead of dry sweeping to prevent resuspending PM2.5 dust.',
      ],
    };
  }

  return {
    label: 'Severe',
    rangeLabel: '401+',
    scaleName: 'India CPCB AQI',
    textColor: '#B63838',
    bgTint: '#B6383818',
    borderColor: '#B63838',
    markerBg: '#B63838',
    summary: 'Public health emergency level (India CPCB Severe). Affects healthy individuals and seriously impacts vulnerable groups.',
    precautions: [
      'Stay indoors with air purification running continuously on medium/high.',
      'Check in with elderly relatives and children via your family safety group.',
      'Postpone outdoor travel until visibility and particulate levels improve.',
    ],
  };
}

export function validatePasswordStrength(password: string): { valid: boolean; reason?: string } {
  if (password.length < 8) {
    return { valid: false, reason: 'Password must be at least 8 characters long.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one uppercase letter.' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one lowercase letter.' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one number.' };
  }
  return { valid: true };
}

export function formatReadingTimestamp(isoString: string): string {
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return 'Timestamp unavailable';
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return 'Timestamp unavailable';
  }
}
