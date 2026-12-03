export interface TurkishCity {
  name: string;
  lat: number;
  lon: number;
  aliases?: string[];
}

/** Provincial centers (il merkezleri). Coordinates are city-center approximations. */
export const TURKISH_PROVINCIAL_CENTERS: TurkishCity[] = [
  { name: 'Adana', lat: 37.0, lon: 35.3213 },
  { name: 'Adıyaman', lat: 37.7648, lon: 38.2786 },
  { name: 'Afyonkarahisar', lat: 38.7507, lon: 30.5567, aliases: ['Afyon'] },
  { name: 'Ağrı', lat: 39.7191, lon: 43.0503 },
  { name: 'Aksaray', lat: 38.3687, lon: 34.037 },
  { name: 'Amasya', lat: 40.6499, lon: 35.8353 },
  { name: 'Ankara', lat: 39.9334, lon: 32.8597 },
  { name: 'Antalya', lat: 36.8969, lon: 30.7133 },
  { name: 'Ardahan', lat: 41.1105, lon: 42.7022 },
  { name: 'Artvin', lat: 41.1828, lon: 41.8183 },
  { name: 'Aydın', lat: 37.856, lon: 27.8416 },
  { name: 'Balıkesir', lat: 39.6484, lon: 27.8826 },
  { name: 'Bartın', lat: 41.6344, lon: 32.3375 },
  { name: 'Batman', lat: 37.8812, lon: 41.1351 },
  { name: 'Bayburt', lat: 40.2552, lon: 40.2249 },
  { name: 'Bilecik', lat: 40.0567, lon: 30.0665 },
  { name: 'Bingöl', lat: 38.8854, lon: 40.4983 },
  { name: 'Bitlis', lat: 38.4006, lon: 42.1095 },
  { name: 'Bolu', lat: 40.7392, lon: 31.6089 },
  { name: 'Burdur', lat: 37.7203, lon: 30.2908 },
  { name: 'Bursa', lat: 40.195, lon: 29.06 },
  { name: 'Çanakkale', lat: 40.1553, lon: 26.4142 },
  { name: 'Çankırı', lat: 40.6013, lon: 33.6134 },
  { name: 'Çorum', lat: 40.5506, lon: 34.9556 },
  { name: 'Denizli', lat: 37.7765, lon: 29.0864 },
  { name: 'Diyarbakır', lat: 37.9144, lon: 40.2306 },
  { name: 'Düzce', lat: 40.8438, lon: 31.1565 },
  { name: 'Edirne', lat: 41.6818, lon: 26.5623 },
  { name: 'Elazığ', lat: 38.681, lon: 39.2264 },
  { name: 'Erzincan', lat: 39.75, lon: 39.5 },
  { name: 'Erzurum', lat: 39.9043, lon: 41.2679 },
  { name: 'Eskişehir', lat: 39.7767, lon: 30.5206 },
  { name: 'Gaziantep', lat: 37.0662, lon: 37.3833, aliases: ['Antep'] },
  { name: 'Giresun', lat: 40.9128, lon: 38.3895 },
  { name: 'Gümüşhane', lat: 40.4386, lon: 39.5086 },
  { name: 'Hakkari', lat: 37.5744, lon: 43.7408 },
  { name: 'Hatay', lat: 36.4018, lon: 36.3498, aliases: ['Antakya'] },
  { name: 'Isparta', lat: 37.7648, lon: 30.5566 },
  { name: 'İstanbul', lat: 41.0082, lon: 28.9784 },
  { name: 'İzmir', lat: 38.4237, lon: 27.1428 },
  { name: 'Kahramanmaraş', lat: 37.5858, lon: 36.9371, aliases: ['Maraş'] },
  { name: 'Karabük', lat: 41.2061, lon: 32.6204 },
  { name: 'Karaman', lat: 37.1759, lon: 33.2287 },
  { name: 'Kars', lat: 40.6013, lon: 43.0975 },
  { name: 'Kastamonu', lat: 41.3887, lon: 33.7827 },
  { name: 'Kayseri', lat: 38.7312, lon: 35.4787 },
  { name: 'Kırıkkale', lat: 39.8468, lon: 33.5153 },
  { name: 'Kırklareli', lat: 41.7355, lon: 27.2256 },
  { name: 'Kırşehir', lat: 39.1425, lon: 34.1709 },
  { name: 'Kilis', lat: 36.7184, lon: 37.1212 },
  { name: 'Kocaeli', lat: 40.8533, lon: 29.8815, aliases: ['İzmit'] },
  { name: 'Konya', lat: 37.8746, lon: 32.4932 },
  { name: 'Kütahya', lat: 39.4242, lon: 29.9833 },
  { name: 'Malatya', lat: 38.3552, lon: 38.3095 },
  { name: 'Manisa', lat: 38.6191, lon: 27.4289 },
  { name: 'Mardin', lat: 37.3212, lon: 40.7245 },
  { name: 'Mersin', lat: 36.8121, lon: 34.6415, aliases: ['İçel'] },
  { name: 'Muğla', lat: 37.2153, lon: 28.3636 },
  { name: 'Muş', lat: 38.9462, lon: 41.7539 },
  { name: 'Nevşehir', lat: 38.6939, lon: 34.6857 },
  { name: 'Niğde', lat: 37.9667, lon: 34.6833 },
  { name: 'Ordu', lat: 40.9839, lon: 37.8764 },
  { name: 'Osmaniye', lat: 37.0742, lon: 36.2478 },
  { name: 'Rize', lat: 41.0201, lon: 40.5234 },
  { name: 'Sakarya', lat: 40.7731, lon: 30.3948, aliases: ['Adapazarı'] },
  { name: 'Samsun', lat: 41.2867, lon: 36.33 },
  { name: 'Siirt', lat: 37.9333, lon: 41.95 },
  { name: 'Sinop', lat: 42.0231, lon: 35.1531 },
  { name: 'Sivas', lat: 39.7477, lon: 37.0179 },
  { name: 'Şanlıurfa', lat: 37.1591, lon: 38.7969, aliases: ['Urfa'] },
  { name: 'Şırnak', lat: 37.5164, lon: 42.4611 },
  { name: 'Tekirdağ', lat: 40.9833, lon: 27.5167 },
  { name: 'Tokat', lat: 40.3167, lon: 36.55 },
  { name: 'Trabzon', lat: 41.0027, lon: 39.7168 },
  { name: 'Tunceli', lat: 39.3074, lon: 39.4388 },
  { name: 'Uşak', lat: 38.6823, lon: 29.4082 },
  { name: 'Van', lat: 38.4891, lon: 43.4089 },
  { name: 'Yalova', lat: 40.65, lon: 29.2667 },
  { name: 'Yozgat', lat: 39.8181, lon: 34.8147 },
  { name: 'Zonguldak', lat: 41.4564, lon: 31.7987 },
];

export function foldTurkish(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

export function resolveTurkishCity(input: string): TurkishCity | null {
  const folded = foldTurkish(input);
  if (!folded) return null;
  for (const city of TURKISH_PROVINCIAL_CENTERS) {
    if (foldTurkish(city.name) === folded) return city;
    if (city.aliases?.some((alias) => foldTurkish(alias) === folded)) return city;
  }
  return null;
}

export const UNKNOWN_CITY_MESSAGE =
  'İl tanınmadı. Türkiye il merkezlerinden birini yazın (ör. İstanbul, İzmir, Şanlıurfa).';
