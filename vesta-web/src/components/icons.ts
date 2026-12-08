/**
 * The complete set of lucide glyphs the console renders. Deep Field has no
 * icon set of its own yet, so icons are kept to navigation and actions (the
 * mobile tab bar, close crosses, action buttons). A state is never an icon:
 * it is a dot or ring with its word (components/Status). Render at
 * `ICON_STROKE_WIDTH` below, passed as the `strokeWidth` prop.
 *
 * Import icons from here, not from `lucide-react` directly, so the set
 * stays enumerable and every view uses the same stroke width.
 */
export {
  AlertTriangle,
  AppWindow,
  ArrowUp,
  ArrowUpCircle,
  Check,
  Download,
  Ellipsis,
  HardDrive,
  Inbox,
  Info,
  LifeBuoy,
  Link,
  LogOut,
  Monitor,
  Moon,
  Package,
  Plus,
  RefreshCw,
  RotateCw,
  ScrollText,
  Server,
  Settings2,
  Sun,
  SunMedium,
  Terminal,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react'

/** Render icons at this stroke width, 16/20px, currentColor. */
export const ICON_STROKE_WIDTH = 1.75
