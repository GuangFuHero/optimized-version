// SPDX-License-Identifier: GPL-3.0-only
import {
  ArrowLeftRight,
  ArrowRight,
  AtSign,
  BadgeCheck,
  BadgeX,
  Bell,
  BellOff,
  BookOpen,
  BriefcaseMedical,
  Building2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CircleMinus,
  ClipboardCheck,
  ClipboardList,
  ClipboardX,
  Clock,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  HandHeart,
  HeartHandshake,
  Hexagon,
  ImageOff,
  Info,
  LayoutList,
  LifeBuoy,
  Link,
  ListChecks,
  Lock,
  LogIn,
  LogOut,
  MapIcon,
  MapPin,
  MapPinPlus,
  Menu,
  Merge,
  Minus,
  MessageCircle,
  Move,
  Newspaper,
  Package,
  PencilLine,
  PenLine,
  Pin,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Settings,
  Share2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldUser,
  SlidersHorizontal,
  Sparkles,
  SquareUserRound,
  Tag,
  Trash2,
  TriangleAlert,
  Truck,
  User,
  UserCheck,
  UserX,
  UserCog,
  UserMinus,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { SvgIcon, type SvgIconProps } from '@mui/material';

import { FacebookBrandIconSvg } from './generated/FacebookBrandIconSvg';
import { GoogleBrandIconSvg } from './generated/GoogleBrandIconSvg';
import { LineBrandIconSvg } from './generated/LineBrandIconSvg';
import { UserAvatarMarkIconSvg } from './generated/UserAvatarMarkIconSvg';
import { XBrandIconSvg } from './generated/XBrandIconSvg';

/**
 * A Lucide icon as an MUI `SvgIcon`, so it takes `sx`, `color` and `fontSize` as the theme sizes and
 * colours icons. For an icon kept outside `Icons`, such as a station type's.
 */
export function themedIcon(component: LucideIcon) {
  return function Icon({ sx, ...props }: SvgIconProps) {
    return (
      <SvgIcon
        component={component}
        inheritViewBox
        {...props}
        sx={[{ fill: 'none' }, ...(Array.isArray(sx) ? sx : [sx])]}
      />
    );
  };
}

export const Icons = {
  plus: themedIcon(Plus),
  minus: themedIcon(Minus),
  map: themedIcon(MapIcon),
  resources: themedIcon(Package),
  incidentLog: themedIcon(Newspaper),
  userManagement: themedIcon(UserCog),
  pin: themedIcon(MapPin),
  settings: themedIcon(Settings),
  support: themedIcon(CircleHelp),
  check: themedIcon(Check),
  close: themedIcon(X),
  details: themedIcon(FileText),
  logistics: themedIcon(Truck),
  aiAnalysis: themedIcon(Sparkles),
  warning: themedIcon(CircleAlert),
  person: themedIcon(UserRound),
  search: themedIcon(Search),
  arrowLeftRight: themedIcon(ArrowLeftRight),
  arrowRight: themedIcon(ArrowRight),
  atSign: themedIcon(AtSign),
  badgeCheck: themedIcon(BadgeCheck),
  badgeX: themedIcon(BadgeX),
  bell: themedIcon(Bell),
  bellOff: themedIcon(BellOff),
  bookOpen: themedIcon(BookOpen),
  briefcaseMedical: themedIcon(BriefcaseMedical),
  building: themedIcon(Building2),
  chevronDown: themedIcon(ChevronDown),
  chevronLeft: themedIcon(ChevronLeft),
  chevronRight: themedIcon(ChevronRight),
  chevronUp: themedIcon(ChevronUp),
  circleCheck: themedIcon(CircleCheck),
  circleMinus: themedIcon(CircleMinus),
  clipboardCheck: themedIcon(ClipboardCheck),
  clipboardList: themedIcon(ClipboardList),
  clipboardX: themedIcon(ClipboardX),
  clock: themedIcon(Clock),
  copy: themedIcon(Copy),
  download: themedIcon(Download),
  ellipsis: themedIcon(Ellipsis),
  externalLink: themedIcon(ExternalLink),
  eye: themedIcon(Eye),
  eyeOff: themedIcon(EyeOff),
  globe: themedIcon(Globe),
  handHeart: themedIcon(HandHeart),
  heartHandshake: themedIcon(HeartHandshake),
  hexagon: themedIcon(Hexagon),
  imageOff: themedIcon(ImageOff),
  info: themedIcon(Info),
  layoutList: themedIcon(LayoutList),
  lifeBuoy: themedIcon(LifeBuoy),
  link: themedIcon(Link),
  listChecks: themedIcon(ListChecks),
  lock: themedIcon(Lock),
  logIn: themedIcon(LogIn),
  logOut: themedIcon(LogOut),
  mapPinPlus: themedIcon(MapPinPlus),
  menu: themedIcon(Menu),
  merge: themedIcon(Merge),
  messageCircle: themedIcon(MessageCircle),
  move: themedIcon(Move),
  pencilLine: themedIcon(PencilLine),
  penLine: themedIcon(PenLine),
  printer: themedIcon(Printer),
  pushPin: themedIcon(Pin),
  refresh: themedIcon(RefreshCw),
  share: themedIcon(Share2),
  shield: themedIcon(Shield),
  shieldAlert: themedIcon(ShieldAlert),
  shieldCheck: themedIcon(ShieldCheck),
  shieldUser: themedIcon(ShieldUser),
  sliders: themedIcon(SlidersHorizontal),
  squareUser: themedIcon(SquareUserRound),
  tag: themedIcon(Tag),
  trash: themedIcon(Trash2),
  triangleAlert: themedIcon(TriangleAlert),
  user: themedIcon(User),
  userCheck: themedIcon(UserCheck),
  userX: themedIcon(UserX),
  userMinus: themedIcon(UserMinus),
  users: themedIcon(Users),
  googleBrand(props: SvgIconProps) {
    return <SvgIcon component={GoogleBrandIconSvg} inheritViewBox {...props} />;
  },
  lineBrand(props: SvgIconProps) {
    return <SvgIcon component={LineBrandIconSvg} inheritViewBox {...props} />;
  },
  facebookBrand(props: SvgIconProps) {
    return (
      <SvgIcon component={FacebookBrandIconSvg} inheritViewBox {...props} />
    );
  },
  xBrand(props: SvgIconProps) {
    return <SvgIcon component={XBrandIconSvg} inheritViewBox {...props} />;
  },
  userAvatarMark(props: SvgIconProps) {
    return (
      <SvgIcon component={UserAvatarMarkIconSvg} inheritViewBox {...props} />
    );
  },
};
