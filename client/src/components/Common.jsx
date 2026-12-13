import { statusLabel } from '../format.js';

export const Pill = ({ status }) => <span className={`pill ${status}`}>{statusLabel(status)}</span>;
export const Route = ({ ride }) => (
  <div className="route"><b>{ride.pickup_label}</b> → <b>{ride.drop_label}</b></div>
);
