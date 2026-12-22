declare module "s2-geometry" {
  const s2: { S2: { keyToLatLng(key: string): { lat: number; lng: number } } };
  export default s2;
}
