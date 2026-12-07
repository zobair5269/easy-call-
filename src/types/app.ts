import type { StoryBgStyle, StoryFontStyle, StoryTextSize } from '../lib/storyBackgrounds';

export interface SelfUser {
  id: string;
  phoneE164: string;
  countryIso: string;
  countryCode: string;
  displayName: string;
  username?: string | null;
  bio: string;
  statusText?: string;
  statusUpdatedAt?: number;
  email?: string | null;
  emailVerified?: boolean;
  phoneVerifiedAt?: number;
  accountStatus?: 'active' | string;
  avatarUrl: string | null;
  language: string;
  qrToken: string;
  discoverableByPhone: boolean;
  discoverableByName: boolean;
  showOnlineStatus: boolean;
  dataSaver: boolean;
  hasRecoveryPin: boolean;
  createdAt: number;
  autoContactSync?: boolean;
  notifyContactJoined?: boolean;
  notifyFriendLogin?: boolean;
}

export interface PublicUser {
  id: string;
  phoneE164?: string;
  countryIso: string;
  countryCode: string;
  displayName: string;
  username?: string | null;
  bio: string;
  statusText?: string;
  statusUpdatedAt?: number;
  avatarUrl: string | null;
  qrToken: string;
  lastSeenAt: number;
  createdAt?: number;
  online?: boolean;
  showOnlineStatus?: boolean;
  isFriend?: boolean;
  requestStatus?: 'accepted' | 'outgoing_pending' | 'incoming_pending' | 'none';
  blockedAt?: number;
  savedName?: string;
  profileName?: string;
}

export interface FriendRequestItem {
  requestId: string;
  createdAt: number;
  user: PublicUser;
}

export interface CallRecordItem {
  id: string;
  peerId: string;
  peerName: string;
  peerAvatarUrl: string | null;
  peerCountryIso: string;
  direction: 'incoming' | 'outgoing';
  callType: 'audio' | 'video';
  status: 'ringing' | 'active' | 'completed' | 'missed' | 'rejected' | 'cancelled';
  startedAt: number;
  endedAt: number | null;
  durationSec: number;
  calleeSeen?: boolean;
  canCallback: boolean;
}

export type ChatMessageType = 'text' | 'image' | 'video' | 'audio' | 'file' | 'system';

export interface MessageReactionSummary {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface ReplyPreview {
  id: string;
  senderId: string;
  senderName?: string;
  body: string;
  msgType?: ChatMessageType | string;
  mediaName?: string | null;
  deletedForEveryone?: boolean;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  receiverId: string;
  groupId?: string | null;
  clientMsgId?: string;
  senderName?: string;
  senderAvatarUrl?: string | null;
  msgType?: ChatMessageType;
  systemEvent?: string | null;
  body: string;
  imageUrl: string | null;
  mediaUrl?: string | null;
  mediaMime?: string | null;
  mediaName?: string | null;
  mediaSize?: number;
  mediaDurationSec?: number;
  replyTo?: ReplyPreview | null;
  forwardedFromId?: string | null;
  editedAt?: number | null;
  deletedForEveryone?: boolean;
  isPinned?: boolean;
  pinnedBy?: string;
  pinnedAt?: number;
  reactions?: MessageReactionSummary[];
  status: 'sending' | 'sent' | 'delivered' | 'read';
  createdAt: number;
  localFailed?: boolean;
  localError?: string;
  uploadProgress?: number;
}

export type GroupRole = 'owner' | 'admin' | 'member';
export type GroupNotifyMode = 'all' | 'mentions' | 'mute';

export interface GroupPermissions {
  whoCanSend: 'all' | 'admins';
  whoCanEditInfo: 'admins' | 'all';
  whoCanAddMembers: 'admins' | 'all';
  whoCanInvite: 'admins' | 'all';
  whoCanSendMedia: 'all' | 'admins';
}

export interface GroupMemberInfo extends PublicUser {
  role: GroupRole;
  joinedAt: number;
  addedBy?: string | null;
}

export interface ChatGroup {
  id: string;
  name: string;
  description?: string;
  avatarUrl?: string | null;
  creatorId: string;
  myRole?: GroupRole;
  myMuted?: boolean;
  myNotifyMode?: GroupNotifyMode;
  permissions?: GroupPermissions;
  inviteToken?: string | null;
  unreadCount?: number;
  pinnedCount?: number;
  pendingInviteCount?: number;
  memberCount?: number;
  members: GroupMemberInfo[];
  lastMessage?: {
    id: string;
    senderId: string;
    senderName: string;
    body: string;
    hasImage: boolean;
    msgType?: string;
    mediaName?: string | null;
    deletedForEveryone?: boolean;
    systemEvent?: string | null;
    createdAt: number;
  } | null;
  lastActivityAt: number;
  createdAt: number;
}

export interface GroupInvitationItem {
  id: string;
  groupId: string;
  groupName: string;
  groupDescription: string;
  groupAvatarUrl: string | null;
  memberCount: number;
  inviter: PublicUser;
  createdAt: number;
}

export interface GroupInvitePreview {
  id: string;
  name: string;
  description: string;
  avatarUrl: string | null;
  memberCount: number;
  alreadyMember: boolean;
}

export type NotificationCategory =
  | 'messages'
  | 'voice_messages'
  | 'missed_calls'
  | 'groups'
  | 'family_guard'
  | 'security'
  | 'account';

export type MessagePreviewMode =
  | 'full'
  | 'sender_only'
  | 'hide_content'
  | 'hide_completely';

export type NotificationSoundPreset = 'default' | 'soft_chime' | 'crystal' | 'silent';

export interface NotificationSettings {
  messagesEnabled: boolean;
  messageSound: NotificationSoundPreset;
  messageVibration: boolean;
  messagePreviewMode: MessagePreviewMode;
  groupsEnabled: boolean;
  groupSound: NotificationSoundPreset;
  groupVibration: boolean;
  groupMentionsOnly: boolean;
  groupMentionAlerts: boolean;
  callVibration: boolean;
  missedCallNotifications: boolean;
  familySecurityAlerts: boolean;
  newDeviceAlerts: boolean;
  accountSecurityAlerts: boolean;
  updatedAt: number;
}

export interface NotificationMeta {
  targetType?: string | null;
  targetId?: string | null;
  subView?: string | null;
  messageId?: string | null;
  msgType?: string | null;
  callId?: string | null;
  callType?: string | null;
  isHiddenChat?: boolean;
  suppressPreview?: boolean;
  previewMode?: MessagePreviewMode;
  suspicious?: boolean;
  [key: string]: unknown;
}

export interface AppNotification {
  id: string;
  type: string;
  category?: NotificationCategory;
  title: string;
  body: string;
  relatedUserId: string | null;
  groupId?: string | null;
  sessionId?: string | null;
  avatarUrl?: string | null;
  senderName?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  meta?: NotificationMeta;
  isRead: boolean;
  createdAt: number;
}

export interface NotificationListResponse {
  notifications: AppNotification[];
  unreadCount?: number;
  categoryCounts?: Record<'all' | NotificationCategory, number>;
  unreadByCategory?: Record<'all' | NotificationCategory, number>;
}

export interface HomeFeedItem {
  peer: PublicUser;
  lastActivityAt: number;
  lastCall: {
    id: string;
    direction: 'incoming' | 'outgoing';
    callType: 'audio' | 'video';
    status: string;
    durationSec: number;
    startedAt: number;
  } | null;
  lastMessage: {
    id: string;
    senderId: string;
    body: string;
    hasImage: boolean;
    msgType?: string;
    mediaName?: string | null;
    mediaDurationSec?: number;
    status?: string;
    deletedForEveryone?: boolean;
    createdAt: number;
  } | null;
  unreadCount: number;
  missedCount?: number;
  pinned?: boolean;
  archived?: boolean;
  muted?: boolean;
  hidePreviews?: boolean;
  screenshotProtection?: boolean;
}

export type StoryVisibility = 'friends' | 'friends_of_friends';
export type StoryMediaType = 'text' | 'image' | 'video';

export interface StoryViewerItem {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  viewedAt: number;
  liked?: boolean;
  relation?: 'friend' | 'friend_of_friend';
}

export interface StoryLikerItem {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  reactedAt: number;
  relation: 'friend' | 'friend_of_friend';
}

export interface StoryLikesSummary {
  storyId: string;
  likeCount: number;
  friends: StoryLikerItem[];
  friendsOfFriends: StoryLikerItem[];
}

export interface StoryHourlyEngagementBucket {
  hourStart: number;
  label: string;
  shortLabel: string;
  views: number;
  likes: number;
}

export interface StoryEngagementResponse {
  storyId: string;
  windowStart: number;
  windowEnd: number;
  totalViews: number;
  totalLikes: number;
  peakHour: string | null;
  hourly: StoryHourlyEngagementBucket[];
  allTotalViews: number;
  allTotalLikes: number;
  allPeakHour: string | null;
  allHourly: StoryHourlyEngagementBucket[];
}

export interface StoryItem {
  id: string;
  authorId: string;
  mediaType: StoryMediaType;
  textContent: string;
  bgStyle: StoryBgStyle;
  textColor?: string;
  fontStyle?: StoryFontStyle;
  textSize?: StoryTextSize;
  mediaUrl: string | null;
  durationSec: number;
  visibility: StoryVisibility;
  createdAt: number;
  expiresAt: number;
  viewedByMe: boolean;
  viewCount?: number;
  viewers?: StoryViewerItem[];
  likedByMe?: boolean;
  likeCount?: number;
}

export interface StoryReactionEvent {
  storyId: string;
  authorId: string;
  reactorId: string;
  reactorName: string;
  reaction: 'heart';
  liked: boolean;
  likeCount: number;
  reactedAt: number;
}

export interface StoryViewEvent {
  storyId: string;
  authorId: string;
  viewCount: number;
  viewer: StoryViewerItem;
}

export interface StoryAuthorGroup {
  author: PublicUser;
  relation: 'friend' | 'friend_of_friend';
  hasUnviewed: boolean;
  latestCreatedAt: number;
  stories: StoryItem[];
}

export type ActiveTab = 'home' | 'contacts' | 'groups' | 'calls' | 'profile' | 'settings';

export type AutoLockDurationSec = 0 | 30 | 60 | 300 | 900;

export interface DeviceSessionItem {
  id: string;
  deviceName: string;
  deviceModel: string;
  osName: string;
  clientType: 'android_app' | 'mobile_web' | 'web';
  locationLabel: string;
  createdAt: number;
  lastActiveAt: number;
  revokedAt: number | null;
  status: 'active' | 'revoked' | 'expired';
  isCurrent: boolean;
  isNewDevice: boolean;
}

export interface SecurityOverview {
  passcodeEnabled: boolean;
  passcodeLength: 4 | 6;
  autoLockSeconds: AutoLockDurationSec;
  lockOnMinimize: boolean;
  lockOnScreenOff: boolean;
  biometricEnabled: boolean;
  biometricCredentialCount: number;
  biometricCredentialIds: string[];
  newDeviceAlerts: boolean;
  activeDeviceCount: number;
  currentSessionId: string | null;
  passcodeLockedUntil: number;
}

export type FamilyRole = 'owner' | 'guardian' | 'member';

export interface FamilyConsentSettings {
  shareDeviceCount: boolean;
  shareSecurityReview: boolean;
  shareNewDeviceAlerts: boolean;
  shareSuspiciousLoginAlerts: boolean;
  shareSecurityChanges: boolean;
  allowSecurityReminders: boolean;
  allowRecoveryGuidance: boolean;
  updatedAt: number;
}

export interface FamilyMemberSharedSecurity {
  activeDeviceCount: number | null;
  lastSecurityReviewAt: number | null;
  passcodeEnabled: boolean | null;
  hasRecoveryPin: boolean | null;
  suspiciousWarningActive: boolean | null;
  isSharingAny: boolean;
}

export interface FamilyMemberItem {
  user: PublicUser;
  role: FamilyRole;
  joinedAt: number;
  isSelf: boolean;
  consentPermissions: FamilyConsentSettings;
  sharedSecurity: FamilyMemberSharedSecurity;
}

export interface FamilyGroupSummary {
  id: string;
  name: string;
  ownerId: string;
  memberCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface FamilyIncomingInvitation {
  id: string;
  familyId: string;
  familyName: string;
  proposedRole: 'guardian' | 'member';
  message: string;
  status: string;
  expiresAt: number;
  createdAt: number;
  inviter: PublicUser;
}

export interface FamilyOutgoingInvitation {
  id: string;
  familyId: string;
  proposedRole: 'guardian' | 'member';
  message: string;
  status: string;
  expiresAt: number;
  createdAt: number;
  invitee: PublicUser;
}

export interface FamilyAlertItem {
  id: string;
  familyId: string | null;
  subjectUserId: string | null;
  category: string;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: number;
}

export interface FamilyActivityItem {
  id: string;
  action: string;
  summary: string;
  actorName: string;
  createdAt: number;
}

export interface FamilyNotificationPrefs {
  notifyInvitations: boolean;
  notifyMembershipChanges: boolean;
  notifySecurityAlerts: boolean;
  notifyPermissionChanges: boolean;
  notifyReminders: boolean;
  updatedAt: number;
}

export interface FamilyGuardOverview {
  hasFamily: boolean;
  family: FamilyGroupSummary | null;
  myRole: FamilyRole | null;
  myConsent: FamilyConsentSettings | null;
  members: FamilyMemberItem[];
  pendingOutgoingInvitations: FamilyOutgoingInvitation[];
  incomingInvitations: FamilyIncomingInvitation[];
  alerts: FamilyAlertItem[];
  unreadAlertsCount: number;
  activityLogs: FamilyActivityItem[];
  notificationPrefs: FamilyNotificationPrefs;
}

export type PrivacyAudience = 'everyone' | 'contacts' | 'nobody';
export type PrivacyCategory =
  | 'last_seen'
  | 'online_status'
  | 'profile_photo'
  | 'about'
  | 'groups'
  | 'calls';
export type CallNotificationPrivacyMode = 'full' | 'minimal' | 'hide_caller';

export interface PrivacySettings {
  lastSeenMode: PrivacyAudience;
  onlineStatusMode: PrivacyAudience;
  profilePhotoMode: PrivacyAudience;
  aboutMode: PrivacyAudience;
  readReceiptsEnabled: boolean;
  typingIndicatorEnabled: boolean;
  groupAddMode: PrivacyAudience;
  callPrivacyMode: PrivacyAudience;
  allowUnknownCallers: boolean;
  callNotificationPrivacy: CallNotificationPrivacyMode;
  showMessagePreviews: boolean;
  mediaVisibility: boolean;
  hideHiddenChatPreviews: boolean;
  privacyChangeAlerts: boolean;
  updatedAt: number;
}

export interface PrivacyExceptionEntry {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  phoneE164?: string;
}

export interface CategoryExceptions {
  neverShare: PrivacyExceptionEntry[];
  alwaysAllow: PrivacyExceptionEntry[];
}

export interface PrivacyOverview {
  settings: PrivacySettings;
  exceptions: Record<PrivacyCategory, CategoryExceptions>;
  hiddenChatsCount: number;
  passcodeEnabled: boolean;
  biometricEnabled: boolean;
}

export interface HiddenChatItem {
  peer: PublicUser;
  lastActivityAt: number;
  hiddenAt: number;
  lastMessage: HomeFeedItem['lastMessage'];
  unreadCount: number;
  pinned?: boolean;
  archived?: boolean;
  muted?: boolean;
  hidePreviews?: boolean;
  screenshotProtection?: boolean;
}

export type ThemeMode = 'system' | 'light' | 'dark';
export type AccentColor = 'sky' | 'teal' | 'indigo' | 'emerald' | 'rose';
export type FontScale = 'small' | 'medium' | 'large';
export type WallpaperPreset = 'default' | 'ocean' | 'mint' | 'lavender' | 'sunset' | 'graphite';

export interface PersonalizationSettings {
  themeMode: ThemeMode;
  accentColor: AccentColor;
  fontSize: FontScale;
  chatWallpaper: string;
  chatWallpaperType: 'preset' | 'image';
  updatedAt: number;
}

export type AutoDownloadRule = 'wifi_mobile' | 'wifi' | 'never';
export type UploadQuality = 'original' | 'standard' | 'data_saver';
export type MediaGalleryCategory = 'photos' | 'videos' | 'documents' | 'voice';

export interface StorageDataSettings {
  autoPhotos: AutoDownloadRule;
  autoVideos: AutoDownloadRule;
  autoDocuments: AutoDownloadRule;
  autoVoice: AutoDownloadRule;
  lowDataMode: boolean;
  uploadQuality: UploadQuality;
  updatedAt: number;
}

export interface DataUsageSummary {
  mobileBytes: number;
  wifiBytes: number;
  mediaUploadBytes: number;
  mediaDownloadBytes: number;
  otherBytes: number;
  totalBytes: number;
  resetAt: number;
  updatedAt: number;
  trackingNote: string;
}

export interface MediaGalleryItem {
  id: string;
  messageId: string;
  uploadId: string | null;
  category: MediaGalleryCategory;
  msgType: 'image' | 'video' | 'audio' | 'file';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  mediaUrl: string;
  body: string;
  senderId: string;
  senderName: string;
  conversationType: 'direct' | 'group';
  conversationId: string;
  conversationTitle: string;
  isHiddenChat: boolean;
  createdAt: number;
  mine: boolean;
  canDeleteForEveryone: boolean;
}

export interface MediaGalleryResponse {
  items: MediaGalleryItem[];
  counts: {
    all: number;
    photos: number;
    videos: number;
    documents: number;
    voice: number;
  };
  sizes: {
    totalBytes: number;
    photosBytes: number;
    videosBytes: number;
    documentsBytes: number;
    voiceBytes: number;
  };
  conversations: Array<{
    conversationType: 'direct' | 'group';
    conversationId: string;
    conversationTitle: string;
    itemCount: number;
  }>;
}

export interface ServerStorageSummary {
  totalBytes: number;
  photosBytes: number;
  videosBytes: number;
  documentsBytes: number;
  voiceBytes: number;
  profileAndWallpaperBytes: number;
  backupBytes: number;
  backupCount: number;
  itemCount: number;
  largeFiles: MediaGalleryItem[];
}

export type LocalDownloadStatus = 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';

export interface LocalDownloadItem {
  id: string;
  mediaId: string;
  messageId?: string;
  url: string;
  fileName: string;
  mimeType: string;
  category: MediaGalleryCategory;
  sizeBytes: number;
  downloadedBytes: number;
  progress: number;
  status: LocalDownloadStatus;
  errorMessage?: string;
  conversationType?: 'direct' | 'group';
  conversationId?: string;
  conversationTitle?: string;
  createdAt: number;
  updatedAt: number;
}

export interface DeviceStorageBreakdown {
  totalAppCacheAndMediaBytes: number;
  tempImageCacheBytes: number;
  tempVideoCacheBytes: number;
  tempFileCacheBytes: number;
  tempDownloadCacheBytes: number;
  downloadedPhotosBytes: number;
  downloadedVideosBytes: number;
  downloadedDocumentsBytes: number;
  downloadedVoiceBytes: number;
  offlineHistoryBytes: number;
  browserStorageUsageBytes: number | null;
  browserStorageQuotaBytes: number | null;
}

export interface ChatBackupItem {
  id: string;
  status: 'in_progress' | 'completed' | 'failed';
  includeText: boolean;
  includePhotos: boolean;
  includeVideos: boolean;
  includeDocuments: boolean;
  includeVoice: boolean;
  messageCount: number;
  mediaCount: number;
  sizeBytes: number;
  fileName: string;
  errorMessage: string;
  createdAt: number;
  completedAt: number | null;
  lastRestoredAt: number | null;
}

