// Unified Solar Icons (https://solar-icons.dev/icons) library for CrewMesh.
// Uses @solar-icons/react Outline by default and automatically switches to Bold when selected/active.
import { forwardRef } from 'react'
import type {
  ComponentPropsWithoutRef,
  ForwardRefExoticComponent,
  ReactElement,
  ReactNode,
  RefAttributes,
} from 'react'
import IconBase from '@solar-icons/react/lib/IconBase'
import {
  AddIcon as O_AddIcon,
  AltArrowDownIcon as O_AltArrowDownIcon,
  AltArrowLeftIcon as O_AltArrowLeftIcon,
  AltArrowRightIcon as O_AltArrowRightIcon,
  AltArrowUpIcon as O_AltArrowUpIcon,
  ArchiveIcon as O_ArchiveIcon,
  ArrowDownIcon as O_ArrowDownIcon,
  ArrowLeftIcon as O_ArrowLeftIcon,
  ArrowRightIcon as O_ArrowRightIcon,
  ArrowRightUpIcon as O_ArrowRightUpIcon,
  ArrowUpIcon as O_ArrowUpIcon,
  BellIcon as O_BellIcon,
  BellRingIcon as O_BellRingIcon,
  BlocksIcon as O_BlocksIcon,
  BoltIcon as O_BoltIcon,
  Book2Icon as O_Book2Icon,
  BookBookmarkIcon as O_BookBookmarkIcon,
  BotIcon as O_BotIcon,
  BoxIcon as O_BoxIcon,
  BracesIcon as O_BracesIcon,
  BugIcon as O_BugIcon,
  Buildings2Icon as O_Buildings2Icon,
  CalendarCheckIcon as O_CalendarCheckIcon,
  CalendarDateIcon as O_CalendarDateIcon,
  CalendarRangeIcon as O_CalendarRangeIcon,
  CaseIcon as O_CaseIcon,
  Chart2Icon as O_Chart2Icon,
  ChartIcon as O_ChartIcon,
  ChatRoundDotsIcon as O_ChatRoundDotsIcon,
  ChatRoundIcon as O_ChatRoundIcon,
  ChatSquareAddIcon as O_ChatSquareAddIcon,
  ChatSquareCodeIcon as O_ChatSquareCodeIcon,
  ChatSquareIcon as O_ChatSquareIcon,
  ChatSquareLineIcon as O_ChatSquareLineIcon,
  CheckCircleIcon as O_CheckCircleIcon,
  CheckIcon as O_CheckIcon,
  CheckReadIcon as O_CheckReadIcon,
  CheckSquareIcon as O_CheckSquareIcon,
  ChecklistIcon as O_ChecklistIcon,
  ChecklistMinimalisticIcon as O_ChecklistMinimalisticIcon,
  CircleDashedIcon as O_CircleDashedIcon,
  CircleDotIcon as O_CircleDotIcon,
  CircleIcon as O_CircleIcon,
  ClipboardIcon as O_ClipboardIcon,
  ClipboardListIcon as O_ClipboardListIcon,
  ClockCircleIcon as O_ClockCircleIcon,
  ClockSquareIcon as O_ClockSquareIcon,
  CloseCircleIcon as O_CloseCircleIcon,
  CloseIcon as O_CloseIcon,
  Code2Icon as O_Code2Icon,
  CodeIcon as O_CodeIcon,
  CoinsIcon as O_CoinsIcon,
  Columns3Icon as O_Columns3Icon,
  CommandIcon as O_CommandIcon,
  CompassIcon as O_CompassIcon,
  CopyIcon as O_CopyIcon,
  CpuBoltIcon as O_CpuBoltIcon,
  CupStarIcon as O_CupStarIcon,
  DangerCircleIcon as O_DangerCircleIcon,
  DangerTriangleIcon as O_DangerTriangleIcon,
  DatabaseIcon as O_DatabaseIcon,
  Dialog2Icon as O_Dialog2Icon,
  DocumentAddIcon as O_DocumentAddIcon,
  DocumentTextIcon as O_DocumentTextIcon,
  DocumentsIcon as O_DocumentsIcon,
  DoubleAltArrowLeftIcon as O_DoubleAltArrowLeftIcon,
  DoubleAltArrowRightIcon as O_DoubleAltArrowRightIcon,
  DownloadMinimalisticIcon as O_DownloadMinimalisticIcon,
  EyeClosedIcon as O_EyeClosedIcon,
  EyeIcon as O_EyeIcon,
  FileIcon as O_FileIcon,
  FileTerminalIcon as O_FileTerminalIcon,
  FilterIcon as O_FilterIcon,
  FiltersIcon as O_FiltersIcon,
  FlagIcon as O_FlagIcon,
  FlaskIcon as O_FlaskIcon,
  FolderGitIcon as O_FolderGitIcon,
  FolderIcon as O_FolderIcon,
  FolderKanbanIcon as O_FolderKanbanIcon,
  FolderOpenIcon as O_FolderOpenIcon,
  ForwardIcon as O_ForwardIcon,
  FullScreenIcon as O_FullScreenIcon,
  GalleryIcon as O_GalleryIcon,
  GitBranchIcon as O_GitBranchIcon,
  GitCommitIcon as O_GitCommitIcon,
  GitForkIcon as O_GitForkIcon,
  GitPullRequestIcon as O_GitPullRequestIcon,
  GlobeIcon as O_GlobeIcon,
  GpsIcon as O_GpsIcon,
  GraphUpIcon as O_GraphUpIcon,
  GripVerticalIcon as O_GripVerticalIcon,
  HashtagIcon as O_HashtagIcon,
  HeadphonesRoundIcon as O_HeadphonesRoundIcon,
  HistoryIcon as O_HistoryIcon,
  Home2Icon as O_Home2Icon,
  InboxIcon as O_InboxIcon,
  InfoCircleIcon as O_InfoCircleIcon,
  KeyMinimalisticIcon as O_KeyMinimalisticIcon,
  KeyboardIcon as O_KeyboardIcon,
  LaptopIcon as O_LaptopIcon,
  LayersIcon as O_LayersIcon,
  LayersMinimalisticIcon as O_LayersMinimalisticIcon,
  LeafIcon as O_LeafIcon,
  LetterIcon as O_LetterIcon,
  LetterOpenedIcon as O_LetterOpenedIcon,
  LibraryIcon as O_LibraryIcon,
  LightbulbIcon as O_LightbulbIcon,
  LinkRoundAngleIcon as O_LinkRoundAngleIcon,
  ListIcon as O_ListIcon,
  ListOrderedIcon as O_ListOrderedIcon,
  ListPlusIcon as O_ListPlusIcon,
  LoaderIcon as O_LoaderIcon,
  LockIcon as O_LockIcon,
  LockKeyholeIcon as O_LockKeyholeIcon,
  Logout2Icon as O_Logout2Icon,
  MagnifierIcon as O_MagnifierIcon,
  MaximizeIcon as O_MaximizeIcon,
  MegaphoneIcon as O_MegaphoneIcon,
  MentionCircleIcon as O_MentionCircleIcon,
  MenuDotsIcon as O_MenuDotsIcon,
  MinimizeIcon as O_MinimizeIcon,
  MinusIcon as O_MinusIcon,
  MonitorIcon as O_MonitorIcon,
  MoveHorizontalIcon as O_MoveHorizontalIcon,
  MoveToFolderIcon as O_MoveToFolderIcon,
  PaletteIcon as O_PaletteIcon,
  PaperclipIcon as O_PaperclipIcon,
  PenIcon as O_PenIcon,
  PenNewSquareIcon as O_PenNewSquareIcon,
  PieChart2Icon as O_PieChart2Icon,
  PinCircleIcon as O_PinCircleIcon,
  PinIcon as O_PinIcon,
  PlaneIcon as O_PlaneIcon,
  PlayIcon as O_PlayIcon,
  PlugCircleIcon as O_PlugCircleIcon,
  PlugIcon as O_PlugIcon,
  ProgrammingIcon as O_ProgrammingIcon,
  PuzzleIcon as O_PuzzleIcon,
  QuestionCircleIcon as O_QuestionCircleIcon,
  QuitFullScreenIcon as O_QuitFullScreenIcon,
  QuoteIcon as O_QuoteIcon,
  RefreshIcon as O_RefreshIcon,
  RestartIcon as O_RestartIcon,
  Rocket2Icon as O_Rocket2Icon,
  RotateClockwiseIcon as O_RotateClockwiseIcon,
  RoundTransferHorizontalIcon as O_RoundTransferHorizontalIcon,
  ScaleIcon as O_ScaleIcon,
  ServerPathIcon as O_ServerPathIcon,
  SettingsIcon as O_SettingsIcon,
  ShareIcon as O_ShareIcon,
  ShieldIcon as O_ShieldIcon,
  ShopIcon as O_ShopIcon,
  SliderHorizontalIcon as O_SliderHorizontalIcon,
  SmartphoneIcon as O_SmartphoneIcon,
  SmileCircleIcon as O_SmileCircleIcon,
  SparklesIcon as O_SparklesIcon,
  SquareTopDownIcon as O_SquareTopDownIcon,
  SsdRoundIcon as O_SsdRoundIcon,
  StarIcon as O_StarIcon,
  StopIcon as O_StopIcon,
  StopwatchIcon as O_StopwatchIcon,
  SuitcaseIcon as O_SuitcaseIcon,
  TableIcon as O_TableIcon,
  TagIcon as O_TagIcon,
  TargetIcon as O_TargetIcon,
  TestTubeIcon as O_TestTubeIcon,
  TextFieldFocusIcon as O_TextFieldFocusIcon,
  TextFormatIcon as O_TextFormatIcon,
  TextHeadingIcon as O_TextHeadingIcon,
  TransferHorizontalIcon as O_TransferHorizontalIcon,
  TranslateIcon as O_TranslateIcon,
  TrashBinTrashIcon as O_TrashBinTrashIcon,
  Tuning2Icon as O_Tuning2Icon,
  UnlinkIcon as O_UnlinkIcon,
  UploadMinimalisticIcon as O_UploadMinimalisticIcon,
  UserCircleIcon as O_UserCircleIcon,
  UserIcon as O_UserIcon,
  UserMinusRoundedIcon as O_UserMinusRoundedIcon,
  UserPlusRoundedIcon as O_UserPlusRoundedIcon,
  UsersGroupRoundedIcon as O_UsersGroupRoundedIcon,
  UsersGroupTwoRoundedIcon as O_UsersGroupTwoRoundedIcon,
  Widget2Icon as O_Widget2Icon,
  WidgetIcon as O_WidgetIcon,
  WorkflowIcon as O_WorkflowIcon,
  WrenchIcon as O_WrenchIcon,
} from '@solar-icons/react/outline'
import {
  AddIcon as B_AddIcon,
  AltArrowDownIcon as B_AltArrowDownIcon,
  AltArrowLeftIcon as B_AltArrowLeftIcon,
  AltArrowRightIcon as B_AltArrowRightIcon,
  AltArrowUpIcon as B_AltArrowUpIcon,
  ArchiveIcon as B_ArchiveIcon,
  ArrowDownIcon as B_ArrowDownIcon,
  ArrowLeftIcon as B_ArrowLeftIcon,
  ArrowRightIcon as B_ArrowRightIcon,
  ArrowRightUpIcon as B_ArrowRightUpIcon,
  ArrowUpIcon as B_ArrowUpIcon,
  BellIcon as B_BellIcon,
  BellRingIcon as B_BellRingIcon,
  BlocksIcon as B_BlocksIcon,
  BoltIcon as B_BoltIcon,
  Book2Icon as B_Book2Icon,
  BookBookmarkIcon as B_BookBookmarkIcon,
  BotIcon as B_BotIcon,
  BoxIcon as B_BoxIcon,
  BracesIcon as B_BracesIcon,
  BugIcon as B_BugIcon,
  Buildings2Icon as B_Buildings2Icon,
  CalendarCheckIcon as B_CalendarCheckIcon,
  CalendarDateIcon as B_CalendarDateIcon,
  CalendarRangeIcon as B_CalendarRangeIcon,
  CaseIcon as B_CaseIcon,
  Chart2Icon as B_Chart2Icon,
  ChartIcon as B_ChartIcon,
  ChatRoundDotsIcon as B_ChatRoundDotsIcon,
  ChatRoundIcon as B_ChatRoundIcon,
  ChatSquareAddIcon as B_ChatSquareAddIcon,
  ChatSquareCodeIcon as B_ChatSquareCodeIcon,
  ChatSquareIcon as B_ChatSquareIcon,
  ChatSquareLineIcon as B_ChatSquareLineIcon,
  CheckCircleIcon as B_CheckCircleIcon,
  CheckIcon as B_CheckIcon,
  CheckReadIcon as B_CheckReadIcon,
  CheckSquareIcon as B_CheckSquareIcon,
  ChecklistIcon as B_ChecklistIcon,
  ChecklistMinimalisticIcon as B_ChecklistMinimalisticIcon,
  CircleDashedIcon as B_CircleDashedIcon,
  CircleDotIcon as B_CircleDotIcon,
  CircleIcon as B_CircleIcon,
  ClipboardIcon as B_ClipboardIcon,
  ClipboardListIcon as B_ClipboardListIcon,
  ClockCircleIcon as B_ClockCircleIcon,
  ClockSquareIcon as B_ClockSquareIcon,
  CloseCircleIcon as B_CloseCircleIcon,
  CloseIcon as B_CloseIcon,
  Code2Icon as B_Code2Icon,
  CodeIcon as B_CodeIcon,
  CoinsIcon as B_CoinsIcon,
  Columns3Icon as B_Columns3Icon,
  CommandIcon as B_CommandIcon,
  CompassIcon as B_CompassIcon,
  CopyIcon as B_CopyIcon,
  CpuBoltIcon as B_CpuBoltIcon,
  CupStarIcon as B_CupStarIcon,
  DangerCircleIcon as B_DangerCircleIcon,
  DangerTriangleIcon as B_DangerTriangleIcon,
  DatabaseIcon as B_DatabaseIcon,
  Dialog2Icon as B_Dialog2Icon,
  DocumentAddIcon as B_DocumentAddIcon,
  DocumentTextIcon as B_DocumentTextIcon,
  DocumentsIcon as B_DocumentsIcon,
  DoubleAltArrowLeftIcon as B_DoubleAltArrowLeftIcon,
  DoubleAltArrowRightIcon as B_DoubleAltArrowRightIcon,
  DownloadMinimalisticIcon as B_DownloadMinimalisticIcon,
  EyeClosedIcon as B_EyeClosedIcon,
  EyeIcon as B_EyeIcon,
  FileIcon as B_FileIcon,
  FileTerminalIcon as B_FileTerminalIcon,
  FilterIcon as B_FilterIcon,
  FiltersIcon as B_FiltersIcon,
  FlagIcon as B_FlagIcon,
  FlaskIcon as B_FlaskIcon,
  FolderGitIcon as B_FolderGitIcon,
  FolderIcon as B_FolderIcon,
  FolderKanbanIcon as B_FolderKanbanIcon,
  FolderOpenIcon as B_FolderOpenIcon,
  ForwardIcon as B_ForwardIcon,
  FullScreenIcon as B_FullScreenIcon,
  GalleryIcon as B_GalleryIcon,
  GitBranchIcon as B_GitBranchIcon,
  GitCommitIcon as B_GitCommitIcon,
  GitForkIcon as B_GitForkIcon,
  GitPullRequestIcon as B_GitPullRequestIcon,
  GlobeIcon as B_GlobeIcon,
  GpsIcon as B_GpsIcon,
  GraphUpIcon as B_GraphUpIcon,
  GripVerticalIcon as B_GripVerticalIcon,
  HashtagIcon as B_HashtagIcon,
  HeadphonesRoundIcon as B_HeadphonesRoundIcon,
  HistoryIcon as B_HistoryIcon,
  Home2Icon as B_Home2Icon,
  InboxIcon as B_InboxIcon,
  InfoCircleIcon as B_InfoCircleIcon,
  KeyMinimalisticIcon as B_KeyMinimalisticIcon,
  KeyboardIcon as B_KeyboardIcon,
  LaptopIcon as B_LaptopIcon,
  LayersIcon as B_LayersIcon,
  LayersMinimalisticIcon as B_LayersMinimalisticIcon,
  LeafIcon as B_LeafIcon,
  LetterIcon as B_LetterIcon,
  LetterOpenedIcon as B_LetterOpenedIcon,
  LibraryIcon as B_LibraryIcon,
  LightbulbIcon as B_LightbulbIcon,
  LinkRoundAngleIcon as B_LinkRoundAngleIcon,
  ListIcon as B_ListIcon,
  ListOrderedIcon as B_ListOrderedIcon,
  ListPlusIcon as B_ListPlusIcon,
  LoaderIcon as B_LoaderIcon,
  LockIcon as B_LockIcon,
  LockKeyholeIcon as B_LockKeyholeIcon,
  Logout2Icon as B_Logout2Icon,
  MagnifierIcon as B_MagnifierIcon,
  MaximizeIcon as B_MaximizeIcon,
  MegaphoneIcon as B_MegaphoneIcon,
  MentionCircleIcon as B_MentionCircleIcon,
  MenuDotsIcon as B_MenuDotsIcon,
  MinimizeIcon as B_MinimizeIcon,
  MinusIcon as B_MinusIcon,
  MonitorIcon as B_MonitorIcon,
  MoveHorizontalIcon as B_MoveHorizontalIcon,
  MoveToFolderIcon as B_MoveToFolderIcon,
  PaletteIcon as B_PaletteIcon,
  PaperclipIcon as B_PaperclipIcon,
  PenIcon as B_PenIcon,
  PenNewSquareIcon as B_PenNewSquareIcon,
  PieChart2Icon as B_PieChart2Icon,
  PinCircleIcon as B_PinCircleIcon,
  PinIcon as B_PinIcon,
  PlaneIcon as B_PlaneIcon,
  PlayIcon as B_PlayIcon,
  PlugCircleIcon as B_PlugCircleIcon,
  PlugIcon as B_PlugIcon,
  ProgrammingIcon as B_ProgrammingIcon,
  PuzzleIcon as B_PuzzleIcon,
  QuestionCircleIcon as B_QuestionCircleIcon,
  QuitFullScreenIcon as B_QuitFullScreenIcon,
  QuoteIcon as B_QuoteIcon,
  RefreshIcon as B_RefreshIcon,
  RestartIcon as B_RestartIcon,
  Rocket2Icon as B_Rocket2Icon,
  RotateClockwiseIcon as B_RotateClockwiseIcon,
  RoundTransferHorizontalIcon as B_RoundTransferHorizontalIcon,
  ScaleIcon as B_ScaleIcon,
  ServerPathIcon as B_ServerPathIcon,
  SettingsIcon as B_SettingsIcon,
  ShareIcon as B_ShareIcon,
  ShieldIcon as B_ShieldIcon,
  ShopIcon as B_ShopIcon,
  SliderHorizontalIcon as B_SliderHorizontalIcon,
  SmartphoneIcon as B_SmartphoneIcon,
  SmileCircleIcon as B_SmileCircleIcon,
  SparklesIcon as B_SparklesIcon,
  SquareTopDownIcon as B_SquareTopDownIcon,
  SsdRoundIcon as B_SsdRoundIcon,
  StarIcon as B_StarIcon,
  StopIcon as B_StopIcon,
  StopwatchIcon as B_StopwatchIcon,
  SuitcaseIcon as B_SuitcaseIcon,
  TableIcon as B_TableIcon,
  TagIcon as B_TagIcon,
  TargetIcon as B_TargetIcon,
  TestTubeIcon as B_TestTubeIcon,
  TextFieldFocusIcon as B_TextFieldFocusIcon,
  TextFormatIcon as B_TextFormatIcon,
  TextHeadingIcon as B_TextHeadingIcon,
  TransferHorizontalIcon as B_TransferHorizontalIcon,
  TranslateIcon as B_TranslateIcon,
  TrashBinTrashIcon as B_TrashBinTrashIcon,
  Tuning2Icon as B_Tuning2Icon,
  UnlinkIcon as B_UnlinkIcon,
  UploadMinimalisticIcon as B_UploadMinimalisticIcon,
  UserCircleIcon as B_UserCircleIcon,
  UserIcon as B_UserIcon,
  UserMinusRoundedIcon as B_UserMinusRoundedIcon,
  UserPlusRoundedIcon as B_UserPlusRoundedIcon,
  UsersGroupRoundedIcon as B_UsersGroupRoundedIcon,
  UsersGroupTwoRoundedIcon as B_UsersGroupTwoRoundedIcon,
  Widget2Icon as B_Widget2Icon,
  WidgetIcon as B_WidgetIcon,
  WorkflowIcon as B_WorkflowIcon,
  WrenchIcon as B_WrenchIcon,
} from '@solar-icons/react/bold'

type RawSolarIcon = typeof O_ArchiveIcon
type RawIconElement = ReactElement<{ iconName?: string; children?: ReactNode }>

export type SolarIconProps = ComponentPropsWithoutRef<RawSolarIcon> & {
  weight?: 'auto' | 'outline' | 'bold'
}
export type SolarIcon = ForwardRefExoticComponent<SolarIconProps & RefAttributes<SVGSVGElement>>
export type LucideIcon = SolarIcon
export { SolarProvider } from '@solar-icons/react'

interface ForwardRefLike {
  render?: (props: Record<string, never>, ref: null) => RawIconElement
}

const layerCache = new WeakMap<object, { iconName?: string; children: ReactNode }>()

function extractLayer(Icon: RawSolarIcon): { iconName?: string; children: ReactNode } {
  const cached = layerCache.get(Icon)
  if (cached) return cached
  const renderFn = (Icon as unknown as ForwardRefLike).render
  const element = typeof renderFn === 'function' ? renderFn({}, null) : null
  const result = {
    iconName: element?.props?.iconName,
    children: element?.props?.children ?? null,
  }
  layerCache.set(Icon, result)
  return result
}

function createAdaptiveIcon(OutlineIcon: RawSolarIcon, BoldIcon: RawSolarIcon): SolarIcon {
  const AdaptiveIcon = forwardRef<SVGSVGElement, SolarIconProps>(function AdaptiveSolarIcon(
    { weight = 'auto', className, ...props },
    ref,
  ) {
    if (weight === 'outline') return <OutlineIcon ref={ref} className={className} {...props} />
    if (weight === 'bold') return <BoldIcon ref={ref} className={className} {...props} />
    const outline = extractLayer(OutlineIcon)
    const bold = extractLayer(BoldIcon)
    if (!outline.children || !bold.children) {
      return <OutlineIcon ref={ref} className={className} {...props} />
    }
    const baseName = outline.iconName?.replace(/-outline$/, '')
    const classes = className ? `solar-adaptive ${className}` : 'solar-adaptive'
    return (
      <IconBase ref={ref} {...props} iconName={baseName} className={classes}>
        <g className="solar-layer-outline">{outline.children}</g>
        <g className="solar-layer-bold">{bold.children}</g>
      </IconBase>
    )
  })
  return AdaptiveIcon
}

export const Archive: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ArchiveIcon, B_ArchiveIcon)
export const ArrowDown: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ArrowDownIcon, B_ArrowDownIcon)
export const ArrowLeft: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ArrowLeftIcon, B_ArrowLeftIcon)
export const ArrowLeftRight: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_TransferHorizontalIcon, B_TransferHorizontalIcon)
export const ArrowRight: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ArrowRightIcon, B_ArrowRightIcon)
export const ArrowRightLeft: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_RoundTransferHorizontalIcon, B_RoundTransferHorizontalIcon)
export const ArrowUp: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ArrowUpIcon, B_ArrowUpIcon)
export const ArrowUpRight: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ArrowRightUpIcon, B_ArrowRightUpIcon)
export const AtSign: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_MentionCircleIcon, B_MentionCircleIcon)
export const BarChart3: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_Chart2Icon, B_Chart2Icon)
export const Beaker: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_TestTubeIcon, B_TestTubeIcon)
export const Bell: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_BellIcon, B_BellIcon)
export const BellRing: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_BellRingIcon, B_BellRingIcon)
export const BookMarked: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_BookBookmarkIcon, B_BookBookmarkIcon)
export const BookOpen: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_Book2Icon, B_Book2Icon)
export const Bot: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_BotIcon, B_BotIcon)
export const BotMessageSquare: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ChatSquareCodeIcon, B_ChatSquareCodeIcon)
export const Box: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_BoxIcon, B_BoxIcon)
export const Boxes: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_BlocksIcon, B_BlocksIcon)
export const Braces: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_BracesIcon, B_BracesIcon)
export const Briefcase: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_SuitcaseIcon, B_SuitcaseIcon)
export const BriefcaseBusiness: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CaseIcon, B_CaseIcon)
export const Bug: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_BugIcon, B_BugIcon)
export const Building2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_Buildings2Icon, B_Buildings2Icon)
export const CalendarCheck: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CalendarCheckIcon, B_CalendarCheckIcon)
export const CalendarDays: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CalendarDateIcon, B_CalendarDateIcon)
export const CalendarRange: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CalendarRangeIcon, B_CalendarRangeIcon)
export const ChartNoAxesColumn: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ChartIcon, B_ChartIcon)
export const ChartPie: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PieChart2Icon, B_PieChart2Icon)
export const Check: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CheckIcon, B_CheckIcon)
export const CheckCheck: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CheckReadIcon, B_CheckReadIcon)
export const CheckCircle2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CheckCircleIcon, B_CheckCircleIcon)
export const ChevronDown: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_AltArrowDownIcon, B_AltArrowDownIcon)
export const ChevronLeft: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_AltArrowLeftIcon, B_AltArrowLeftIcon)
export const ChevronRight: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_AltArrowRightIcon, B_AltArrowRightIcon)
export const ChevronsLeft: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_DoubleAltArrowLeftIcon, B_DoubleAltArrowLeftIcon)
export const ChevronsRight: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_DoubleAltArrowRightIcon, B_DoubleAltArrowRightIcon)
export const ChevronUp: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_AltArrowUpIcon, B_AltArrowUpIcon)
export const Circle: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CircleIcon, B_CircleIcon)
export const CircleAlert: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_DangerCircleIcon, B_DangerCircleIcon)
export const CircleCheck: SolarIcon = CheckCircle2
export const CircleDashed: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CircleDashedIcon, B_CircleDashedIcon)
export const CircleDot: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CircleDotIcon, B_CircleDotIcon)
export const CircleHelp: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_QuestionCircleIcon, B_QuestionCircleIcon)
export const CircleUserRound: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_UserCircleIcon, B_UserCircleIcon)
export const CircleX: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CloseCircleIcon, B_CloseCircleIcon)
export const Clipboard: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ClipboardIcon, B_ClipboardIcon)
export const ClipboardList: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ClipboardListIcon, B_ClipboardListIcon)
export const Clock: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ClockCircleIcon, B_ClockCircleIcon)
export const Clock3: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ClockSquareIcon, B_ClockSquareIcon)
export const Code2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_Code2Icon, B_Code2Icon)
export const CodeXml: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CodeIcon, B_CodeIcon)
export const Coins: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CoinsIcon, B_CoinsIcon)
export const Columns3: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_Columns3Icon, B_Columns3Icon)
export const Command: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CommandIcon, B_CommandIcon)
export const Compass: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CompassIcon, B_CompassIcon)
export const Copy: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CopyIcon, B_CopyIcon)
export const Cpu: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CpuBoltIcon, B_CpuBoltIcon)
export const Database: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_DatabaseIcon, B_DatabaseIcon)
export const Download: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_DownloadMinimalisticIcon, B_DownloadMinimalisticIcon)
export const Ellipsis: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_MenuDotsIcon, B_MenuDotsIcon)
export const ExternalLink: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_SquareTopDownIcon, B_SquareTopDownIcon)
export const Eye: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_EyeIcon, B_EyeIcon)
export const EyeOff: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_EyeClosedIcon, B_EyeClosedIcon)
export const File: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_FileIcon, B_FileIcon)
export const FilePlus2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_DocumentAddIcon, B_DocumentAddIcon)
export const Files: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_DocumentsIcon, B_DocumentsIcon)
export const FileText: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_DocumentTextIcon, B_DocumentTextIcon)
export const Filter: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_FilterIcon, B_FilterIcon)
export const Flag: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_FlagIcon, B_FlagIcon)
export const FlaskConical: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_FlaskIcon, B_FlaskIcon)
export const Folder: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_FolderIcon, B_FolderIcon)
export const FolderGit2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_FolderGitIcon, B_FolderGitIcon)
export const FolderInput: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_MoveToFolderIcon, B_MoveToFolderIcon)
export const FolderKanban: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_FolderKanbanIcon, B_FolderKanbanIcon)
export const FolderOpen: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_FolderOpenIcon, B_FolderOpenIcon)
export const Forward: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ForwardIcon, B_ForwardIcon)
export const GitBranch: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_GitBranchIcon, B_GitBranchIcon)
export const GitCommitHorizontal: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_GitCommitIcon, B_GitCommitIcon)
export const GitFork: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_GitForkIcon, B_GitForkIcon)
export const GitPullRequest: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_GitPullRequestIcon, B_GitPullRequestIcon)
export const Globe2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_GlobeIcon, B_GlobeIcon)
export const Grip: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_WidgetIcon, B_WidgetIcon)
export const GripVertical: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_GripVerticalIcon, B_GripVerticalIcon)
export const HardDrive: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_SsdRoundIcon, B_SsdRoundIcon)
export const Hash: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_HashtagIcon, B_HashtagIcon)
export const Heading1: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_TextHeadingIcon, B_TextHeadingIcon)
export const Heading2: SolarIcon = Heading1
export const Heading3: SolarIcon = Heading1
export const Headphones: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_HeadphonesRoundIcon, B_HeadphonesRoundIcon)
export const History: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_HistoryIcon, B_HistoryIcon)
export const House: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_Home2Icon, B_Home2Icon)
export const Image: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_GalleryIcon, B_GalleryIcon)
export const Inbox: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_InboxIcon, B_InboxIcon)
export const Info: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_InfoCircleIcon, B_InfoCircleIcon)
export const Keyboard: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_KeyboardIcon, B_KeyboardIcon)
export const KeyRound: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_KeyMinimalisticIcon, B_KeyMinimalisticIcon)
export const Languages: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_TranslateIcon, B_TranslateIcon)
export const Laptop: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LaptopIcon, B_LaptopIcon)
export const Layers: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LayersIcon, B_LayersIcon)
export const Layers3: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LayersMinimalisticIcon, B_LayersMinimalisticIcon)
export const Leaf: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LeafIcon, B_LeafIcon)
export const Library: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LibraryIcon, B_LibraryIcon)
export const Lightbulb: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LightbulbIcon, B_LightbulbIcon)
export const Link2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LinkRoundAngleIcon, B_LinkRoundAngleIcon)
export const List: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ListIcon, B_ListIcon)
export const ListChecks: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ChecklistIcon, B_ChecklistIcon)
export const ListFilter: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_FiltersIcon, B_FiltersIcon)
export const ListOrdered: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ListOrderedIcon, B_ListOrderedIcon)
export const ListPlus: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ListPlusIcon, B_ListPlusIcon)
export const ListTodo: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ChecklistMinimalisticIcon, B_ChecklistMinimalisticIcon)
export const LoaderCircle: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LoaderIcon, B_LoaderIcon)
export const LocateFixed: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_GpsIcon, B_GpsIcon)
export const Lock: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LockIcon, B_LockIcon)
export const LockKeyhole: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LockKeyholeIcon, B_LockKeyholeIcon)
export const LogOut: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_Logout2Icon, B_Logout2Icon)
export const Mail: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LetterIcon, B_LetterIcon)
export const MailCheck: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_LetterOpenedIcon, B_LetterOpenedIcon)
export const Maximize: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_MaximizeIcon, B_MaximizeIcon)
export const Maximize2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_FullScreenIcon, B_FullScreenIcon)
export const Megaphone: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_MegaphoneIcon, B_MegaphoneIcon)
export const MessageCircle: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ChatRoundIcon, B_ChatRoundIcon)
export const MessageCircleMore: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ChatRoundDotsIcon, B_ChatRoundDotsIcon)
export const MessageSquare: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ChatSquareIcon, B_ChatSquareIcon)
export const MessageSquarePlus: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ChatSquareAddIcon, B_ChatSquareAddIcon)
export const MessageSquareText: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ChatSquareLineIcon, B_ChatSquareLineIcon)
export const MessagesSquare: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_Dialog2Icon, B_Dialog2Icon)
export const Minimize: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_MinimizeIcon, B_MinimizeIcon)
export const Minimize2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_QuitFullScreenIcon, B_QuitFullScreenIcon)
export const Minus: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_MinusIcon, B_MinusIcon)
export const Monitor: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_MonitorIcon, B_MonitorIcon)
export const MoreHorizontal: SolarIcon = Ellipsis
export const MoveHorizontal: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_MoveHorizontalIcon, B_MoveHorizontalIcon)
export const Palette: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PaletteIcon, B_PaletteIcon)
export const Paperclip: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PaperclipIcon, B_PaperclipIcon)
export const Pencil: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PenIcon, B_PenIcon)
export const PenLine: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PenNewSquareIcon, B_PenNewSquareIcon)
export const Pin: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PinIcon, B_PinIcon)
export const PinOff: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PinCircleIcon, B_PinCircleIcon)
export const Play: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PlayIcon, B_PlayIcon)
export const Plug: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PlugCircleIcon, B_PlugCircleIcon)
export const Plus: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_AddIcon, B_AddIcon)
export const Puzzle: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PuzzleIcon, B_PuzzleIcon)
export const Quote: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_QuoteIcon, B_QuoteIcon)
export const RefreshCw: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_RefreshIcon, B_RefreshIcon)
export const Rocket: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_Rocket2Icon, B_Rocket2Icon)
export const RotateCcw: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_RestartIcon, B_RestartIcon)
export const RotateCw: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_RotateClockwiseIcon, B_RotateClockwiseIcon)
export const Scale: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ScaleIcon, B_ScaleIcon)
export const Search: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_MagnifierIcon, B_MagnifierIcon)
export const Send: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PlaneIcon, B_PlaneIcon)
export const Settings: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_SettingsIcon, B_SettingsIcon)
export const Settings2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_Tuning2Icon, B_Tuning2Icon)
export const Shapes: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_Widget2Icon, B_Widget2Icon)
export const Share2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ShareIcon, B_ShareIcon)
export const Shield: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ShieldIcon, B_ShieldIcon)
export const SlidersHorizontal: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_SliderHorizontalIcon, B_SliderHorizontalIcon)
export const Smartphone: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_SmartphoneIcon, B_SmartphoneIcon)
export const SmilePlus: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_SmileCircleIcon, B_SmileCircleIcon)
export const Sparkles: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_SparklesIcon, B_SparklesIcon)
export const Square: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_StopIcon, B_StopIcon)
export const SquareCheck: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CheckSquareIcon, B_CheckSquareIcon)
export const SquareTerminal: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ProgrammingIcon, B_ProgrammingIcon)
export const Star: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_StarIcon, B_StarIcon)
export const Store: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ShopIcon, B_ShopIcon)
export const Table2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_TableIcon, B_TableIcon)
export const Tag: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_TagIcon, B_TagIcon)
export const Target: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_TargetIcon, B_TargetIcon)
export const Terminal: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_FileTerminalIcon, B_FileTerminalIcon)
export const TextCursorInput: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_TextFieldFocusIcon, B_TextFieldFocusIcon)
export const Timer: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_StopwatchIcon, B_StopwatchIcon)
export const Trash2: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_TrashBinTrashIcon, B_TrashBinTrashIcon)
export const TrendingUp: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_GraphUpIcon, B_GraphUpIcon)
export const TriangleAlert: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_DangerTriangleIcon, B_DangerTriangleIcon)
export const Trophy: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CupStarIcon, B_CupStarIcon)
export const Type: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_TextFormatIcon, B_TextFormatIcon)
export const Unlink: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_UnlinkIcon, B_UnlinkIcon)
export const Unplug: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_PlugIcon, B_PlugIcon)
export const Upload: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_UploadMinimalisticIcon, B_UploadMinimalisticIcon)
export const UserPlus: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_UserPlusRoundedIcon, B_UserPlusRoundedIcon)
export const UserRound: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_UserIcon, B_UserIcon)
export const UserRoundMinus: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_UserMinusRoundedIcon, B_UserMinusRoundedIcon)
export const UserRoundPlus: SolarIcon = UserPlus
export const Users: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_UsersGroupTwoRoundedIcon, B_UsersGroupTwoRoundedIcon)
export const UsersRound: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_UsersGroupRoundedIcon, B_UsersGroupRoundedIcon)
export const Webhook: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_ServerPathIcon, B_ServerPathIcon)
export const Workflow: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_WorkflowIcon, B_WorkflowIcon)
export const Wrench: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_WrenchIcon, B_WrenchIcon)
export const X: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_CloseIcon, B_CloseIcon)
export const Zap: SolarIcon = /* @__PURE__ */ createAdaptiveIcon(O_BoltIcon, B_BoltIcon)
