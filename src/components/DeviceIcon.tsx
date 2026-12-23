import {
  Cpu,
  Gamepad2,
  HelpCircle,
  Laptop,
  Router,
  Smartphone,
  Tv,
} from 'lucide-react';
import type { DeviceType } from '../types/network';

interface DeviceIconProps {
  type: DeviceType;
  className?: string;
}

export function DeviceIcon({ type, className = 'w-4 h-4' }: DeviceIconProps) {
  switch (type) {
    case 'phone':
      return <Smartphone className={className} />;
    case 'laptop':
      return <Laptop className={className} />;
    case 'tv':
      return <Tv className={className} />;
    case 'console':
      return <Gamepad2 className={className} />;
    case 'iot':
      return <Cpu className={className} />;
    case 'router':
      return <Router className={className} />;
    default:
      return <HelpCircle className={className} />;
  }
}
