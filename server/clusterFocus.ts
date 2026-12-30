/**
 * Cluster focus radius from the surge verification log.
 *
 * 25 recorded M>=4 follow-ups after a critical cluster:
 * median 9.5 km, p90 33.4 km, p95 36.3 km, max 50.2 km.
 * 24 of 25 landed within 40 km of the cluster center.
 *
 * The monitored circle is this radius (80 km diameter), not the old 75 km / 150 km circle.
 */
export const CLUSTER_FOCUS_RADIUS_KM = 40;
export const CLUSTER_FOCUS_DIAMETER_KM = CLUSTER_FOCUS_RADIUS_KM * 2;
