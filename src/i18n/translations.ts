export interface LanguageOption {
  code: 'en' | 'bn' | 'ar';
  nativeName: string;
  englishName: string;
  dir: 'ltr' | 'rtl';
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', nativeName: 'English', englishName: 'English', dir: 'ltr' },
  { code: 'bn', nativeName: 'বাংলা', englishName: 'Bengali', dir: 'ltr' },
  { code: 'ar', nativeName: 'العربية', englishName: 'Arabic', dir: 'rtl' },
];

export type TranslationKeys =
  | 'appName'
  | 'tagline'
  | 'freePolicyBadge'
  | 'welcomeTitle'
  | 'welcomeSubtitle'
  | 'chooseLanguage'
  | 'detectedCountry'
  | 'selectCountry'
  | 'phoneNumberLabel'
  | 'phoneNumberPlaceholder'
  | 'displayNameLabel'
  | 'displayNamePlaceholder'
  | 'sendOtp'
  | 'verifyOtp'
  | 'otpTitle'
  | 'otpSentTo'
  | 'otpCodeLabel'
  | 'previewOtpNotice'
  | 'changeNumber'
  | 'recoverWithPin'
  | 'recoveryPinLabel'
  | 'signInWithPin'
  | 'navHome'
  | 'navChats'
  | 'navCalls'
  | 'navContacts'
  | 'navGroups'
  | 'navProfile'
  | 'navSettings'
  | 'searchPlaceholder'
  | 'scanQr'
  | 'syncContacts'
  | 'friendRequests'
  | 'friendsTitle'
  | 'noFriendsYet'
  | 'noFriendsHint'
  | 'audioCall'
  | 'videoCall'
  | 'message'
  | 'online'
  | 'offline'
  | 'incomingCall'
  | 'outgoingCall'
  | 'accept'
  | 'reject'
  | 'endCall'
  | 'mute'
  | 'unmute'
  | 'speaker'
  | 'cameraOn'
  | 'cameraOff'
  | 'flipCamera'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'dataSaverActive'
  | 'callAll'
  | 'callIncoming'
  | 'callOutgoing'
  | 'callMissed'
  | 'clearHistory'
  | 'noCallsYet'
  | 'callBack'
  | 'contactsTitle'
  | 'searchResults'
  | 'sendRequest'
  | 'requestSent'
  | 'acceptRequest'
  | 'rejectRequest'
  | 'noRequests'
  | 'contactsPermissionTitle'
  | 'contactsPermissionBody'
  | 'allowContactsSync'
  | 'uploadVcf'
  | 'pasteNumbersHint'
  | 'findMatches'
  | 'myQrCode'
  | 'scanQrCode'
  | 'qrInstruction'
  | 'enterQrManually'
  | 'lookupQr'
  | 'profileTitle'
  | 'editProfile'
  | 'uploadPhoto'
  | 'changePhoto'
  | 'removePhoto'
  | 'viewPhoto'
  | 'takePhoto'
  | 'chooseFromGallery'
  | 'cropPhotoTitle'
  | 'savePhoto'
  | 'zoomLabel'
  | 'dragToReposition'
  | 'bioLabel'
  | 'aboutLabel'
  | 'statusLabel'
  | 'statusPlaceholder'
  | 'quickStatuses'
  | 'clearStatus'
  | 'usernameLabel'
  | 'usernameHint'
  | 'usernameChecking'
  | 'usernameAvailable'
  | 'memberSince'
  | 'publicProfilePreview'
  | 'publicPreviewHint'
  | 'copyUsername'
  | 'copyProfileLink'
  | 'shareProfile'
  | 'copiedNotice'
  | 'saveProfile'
  | 'savedNotice'
  | 'cancel'
  | 'appearance'
  | 'appearanceSubtitle'
  | 'themeMode'
  | 'systemTheme'
  | 'lightMode'
  | 'darkMode'
  | 'accentColor'
  | 'accentSky'
  | 'accentTeal'
  | 'accentIndigo'
  | 'accentEmerald'
  | 'accentRose'
  | 'fontSize'
  | 'fontSmall'
  | 'fontMedium'
  | 'fontLarge'
  | 'chatWallpaper'
  | 'uploadCustomWallpaper'
  | 'wallpaperDefault'
  | 'wallpaperOcean'
  | 'wallpaperMint'
  | 'wallpaperLavender'
  | 'wallpaperSunset'
  | 'wallpaperGraphite'
  | 'language'
  | 'languageSubtitle'
  | 'languageSavedNote'
  | 'accountSettings'
  | 'accountInfo'
  | 'registeredPhone'
  | 'phoneVerified'
  | 'changePhoneNumber'
  | 'emailAddress'
  | 'addEmail'
  | 'changeEmail'
  | 'removeEmail'
  | 'verifyEmail'
  | 'emailNotAdded'
  | 'verifiedBadge'
  | 'easyIdLabel'
  | 'accountStatusLabel'
  | 'accountStatusActive'
  | 'securityPasscodePin'
  | 'activeDevices'
  | 'privacySettings'
  | 'familyGuard'
  | 'smartNotifications'
  | 'dataSaver'
  | 'dataSaverDesc'
  | 'privacySecurity'
  | 'discoverPhone'
  | 'discoverName'
  | 'showOnline'
  | 'setRecoveryPin'
  | 'blockedUsers'
  | 'unblock'
  | 'blockUser'
  | 'reportUser'
  | 'removeFriend'
  | 'logout'
  | 'logoutConfirmTitle'
  | 'logoutConfirmBody'
  | 'confirmLogout'
  | 'deleteAccount'
  | 'deleteAccountConfirm'
  | 'deleteAccountWarning'
  | 'typeDeleteConfirm'
  | 'reauthMethodLabel'
  | 'reauthOtpOption'
  | 'reauthRecoveryPinOption'
  | 'reauthAppPasscodeOption'
  | 'sendDeleteOtp'
  | 'deleteAccountPermanently'
  | 'notifications'
  | 'markAllRead'
  | 'noNotifications'
  | 'typeMessage'
  | 'send'
  | 'shareImage'
  | 'encryptionNote'
  | 'close'
  | 'back'
  | 'groupsTitle'
  | 'createGroup'
  | 'noGroupsYet'
  | 'noChatsYet'
  | 'offlineBanner'
  | 'hiddenChats'
  | 'newChat';

const EN: Record<TranslationKeys, string> = {
  appName: 'EASY CALL',
  tagline: 'One World. One Connection.',
  freePolicyBadge: '100% Free Worldwide · No Ads · No Subscriptions',
  welcomeTitle: 'Simple, clear calls with the people you love.',
  welcomeSubtitle:
    'Built for every country, every language, and every generation. Only approved friends can call or message you.',
  chooseLanguage: 'Language',
  detectedCountry: 'Detected country',
  selectCountry: 'Country',
  phoneNumberLabel: 'Mobile phone number',
  phoneNumberPlaceholder: 'Phone number without leading zero',
  displayNameLabel: 'Your name (optional)',
  displayNamePlaceholder: 'e.g. Rahim Ahmed',
  sendOtp: 'Send Verification Code',
  verifyOtp: 'Verify & Continue',
  otpTitle: 'Enter 6-digit code',
  otpSentTo: 'Code sent to',
  otpCodeLabel: 'Verification code',
  previewOtpNotice: 'Preview SMS code (configure Twilio in .env for live carrier SMS):',
  changeNumber: 'Change phone number',
  recoverWithPin: 'Use Recovery PIN instead',
  recoveryPinLabel: 'Recovery PIN (4–8 digits)',
  signInWithPin: 'Sign In with PIN',
  navHome: 'Home',
  navChats: 'Chats',
  navCalls: 'Calls',
  navContacts: 'Contacts',
  navGroups: 'Groups',
  navProfile: 'Profile',
  navSettings: 'Settings',
  searchPlaceholder: 'Search by name, @username, or +phone...',
  scanQr: 'QR Code',
  syncContacts: 'Contacts',
  friendRequests: 'Friend Requests',
  friendsTitle: 'Your Friends',
  noFriendsYet: 'No friends added yet',
  noFriendsHint:
    'Search by @username, full phone number, scan a QR code, or sync your contacts to connect.',
  audioCall: 'Audio Call',
  videoCall: 'Video Call',
  message: 'Message',
  online: 'Online',
  offline: 'Offline',
  incomingCall: 'Incoming call',
  outgoingCall: 'Calling...',
  accept: 'Accept',
  reject: 'Reject',
  endCall: 'End Call',
  mute: 'Mute',
  unmute: 'Unmute',
  speaker: 'Speaker',
  cameraOn: 'Camera On',
  cameraOff: 'Camera Off',
  flipCamera: 'Flip Camera',
  connecting: 'Connecting...',
  connected: 'Connected',
  reconnecting: 'Reconnecting...',
  dataSaverActive: 'Data Saver Active',
  callAll: 'All',
  callIncoming: 'Incoming',
  callOutgoing: 'Outgoing',
  callMissed: 'Missed',
  clearHistory: 'Clear History',
  noCallsYet: 'No call history yet',
  callBack: 'Call Back',
  contactsTitle: 'Contacts & Requests',
  searchResults: 'Search Results',
  sendRequest: 'Add Friend',
  requestSent: 'Request Sent',
  acceptRequest: 'Accept',
  rejectRequest: 'Reject',
  noRequests: 'No pending friend requests',
  contactsPermissionTitle: 'Find friends from your phone contacts',
  contactsPermissionBody:
    'With your permission, EASY CALL checks which numbers are registered. Your contacts are never exposed to other users.',
  allowContactsSync: 'Open Phone Contacts',
  uploadVcf: 'Import .vcf File',
  pasteNumbersHint: 'Or enter full international numbers (one per line, e.g. +88017...)',
  findMatches: 'Find EASY CALL Friends',
  myQrCode: 'My QR Code',
  scanQrCode: 'Scan QR Code',
  qrInstruction: 'Friends can scan your personal QR code to send a Friend Request.',
  enterQrManually: 'Or enter QR code ID (e.g. EC-A1B2C3...)',
  lookupQr: 'Find Person',
  profileTitle: 'My Profile',
  editProfile: 'Edit Profile',
  uploadPhoto: 'Upload Photo',
  changePhoto: 'Change Photo',
  removePhoto: 'Remove Photo',
  viewPhoto: 'View Full Photo',
  takePhoto: 'Take Photo with Camera',
  chooseFromGallery: 'Choose from Gallery',
  cropPhotoTitle: 'Adjust & Crop Profile Photo',
  savePhoto: 'Apply Photo',
  zoomLabel: 'Zoom',
  dragToReposition: 'Drag image to center your face inside the circle',
  bioLabel: 'About',
  aboutLabel: 'About',
  statusLabel: 'Current Status',
  statusPlaceholder: 'What are you up to right now?',
  quickStatuses: 'Quick status',
  clearStatus: 'Clear',
  usernameLabel: 'Username',
  usernameHint: '3–24 chars: letters, numbers, and single underscores (_)',
  usernameChecking: 'Checking availability...',
  usernameAvailable: 'Username is available',
  memberSince: 'Member since',
  publicProfilePreview: 'Public Profile Preview',
  publicPreviewHint: 'Preview how contacts or others see your profile under your Privacy rules.',
  copyUsername: 'Copy @username',
  copyProfileLink: 'Copy Profile Link',
  shareProfile: 'Share Profile',
  copiedNotice: 'Copied',
  saveProfile: 'Save Changes',
  savedNotice: 'Saved',
  cancel: 'Cancel',
  appearance: 'Appearance & Theme',
  appearanceSubtitle: 'Theme mode, accent color, font size & chat wallpaper',
  themeMode: 'Theme Mode',
  systemTheme: 'System',
  lightMode: 'Light',
  darkMode: 'Dark',
  accentColor: 'Accent Color',
  accentSky: 'Ocean Blue',
  accentTeal: 'Easy Teal',
  accentIndigo: 'Indigo',
  accentEmerald: 'Emerald',
  accentRose: 'Rose',
  fontSize: 'Text Size',
  fontSmall: 'Small',
  fontMedium: 'Medium',
  fontLarge: 'Large',
  chatWallpaper: 'Chat Wallpaper',
  uploadCustomWallpaper: 'Upload Photo Wallpaper',
  wallpaperDefault: 'Classic',
  wallpaperOcean: 'Ocean Mist',
  wallpaperMint: 'Soft Mint',
  wallpaperLavender: 'Lavender',
  wallpaperSunset: 'Warm Sunset',
  wallpaperGraphite: 'Graphite',
  language: 'Language',
  languageSubtitle: 'Choose your preferred app display language',
  languageSavedNote: 'Interface labels update right away; message contents remain untouched.',
  accountSettings: 'Account Settings',
  accountInfo: 'Account Information',
  registeredPhone: 'Registered Phone Number',
  phoneVerified: 'Verified Phone',
  changePhoneNumber: 'Change Phone Number',
  emailAddress: 'Email Address',
  addEmail: 'Add & Verify Email',
  changeEmail: 'Change Email',
  removeEmail: 'Remove Email',
  verifyEmail: 'Verify Email',
  emailNotAdded: 'Not added yet',
  verifiedBadge: 'Verified',
  easyIdLabel: 'EASY CALL ID',
  accountStatusLabel: 'Account Status',
  accountStatusActive: 'Active',
  securityPasscodePin: 'Security, Passcode & Recovery PIN',
  activeDevices: 'Active Devices',
  privacySettings: 'Privacy Settings',
  familyGuard: 'Family Guard',
  smartNotifications: 'Notifications & Alerts',
  dataSaver: 'Data Saver',
  dataSaverDesc: 'Reduces video quality and optimizes audio for weak internet connections.',
  privacySecurity: 'Privacy & Security',
  discoverPhone: 'Allow finding me by full phone number',
  discoverName: 'Allow finding me by display name',
  showOnline: 'Show when I am online to friends',
  setRecoveryPin: 'Set Account Recovery PIN (4–8 digits)',
  blockedUsers: 'Blocked Users',
  unblock: 'Unblock',
  blockUser: 'Block',
  reportUser: 'Report',
  removeFriend: 'Remove Friend',
  logout: 'Sign Out',
  logoutConfirmTitle: 'Sign out from this device?',
  logoutConfirmBody:
    'Your chats, groups, contacts, and other signed-in devices stay safe. You can sign back in anytime.',
  confirmLogout: 'Sign Out',
  deleteAccount: 'Delete Account',
  deleteAccountConfirm: 'Permanently delete your account, profile photo, and contacts?',
  deleteAccountWarning:
    'This permanently deletes your profile, uploads, sessions, and contact links. Your remaining groups transfer ownership automatically.',
  typeDeleteConfirm: 'Type DELETE to confirm',
  reauthMethodLabel: 'Verify your identity to delete',
  reauthOtpOption: 'Verification Code (SMS)',
  reauthRecoveryPinOption: 'Recovery PIN',
  reauthAppPasscodeOption: 'App Passcode',
  sendDeleteOtp: 'Send Verification Code',
  deleteAccountPermanently: 'Permanently Delete Account',
  notifications: 'Notifications',
  markAllRead: 'Mark all read',
  noNotifications: 'No notifications yet',
  typeMessage: 'Write a message...',
  send: 'Send',
  shareImage: 'Share Photo',
  encryptionNote: 'Protected with TLS & WebRTC DTLS-SRTP media encryption.',
  close: 'Close',
  back: 'Back',
  groupsTitle: 'Groups',
  createGroup: 'New Group',
  noGroupsYet: 'No groups yet',
  noChatsYet: 'No conversations yet',
  offlineBanner: 'You appear offline. Reconnecting automatically...',
  hiddenChats: 'Hidden Chats',
  newChat: 'New Chat',
};

const BN: Record<TranslationKeys, string> = {
  appName: 'EASY CALL',
  tagline: 'এক বিশ্ব। এক সংযোগ।',
  freePolicyBadge: 'বিশ্বজুড়ে ১০০% ফ্রি · কোনো বিজ্ঞাপন নেই · কোনো সাবস্ক্রিপশন নেই',
  welcomeTitle: 'প্রিয়জনের সাথে সহজ ও স্পষ্ট কল।',
  welcomeSubtitle:
    'প্রতিটি দেশ, ভাষা ও প্রজন্মের জন্য তৈরি। কেবল অনুমোদিত বন্ধুরাই আপনাকে কল বা মেসেজ করতে পারবেন।',
  chooseLanguage: 'ভাষা',
  detectedCountry: 'শনাক্তকৃত দেশ',
  selectCountry: 'দেশ',
  phoneNumberLabel: 'মোবাইল নম্বর',
  phoneNumberPlaceholder: 'শুরুর শূন্য ছাড়া নম্বর লিখুন',
  displayNameLabel: 'আপনার নাম (ঐচ্ছিক)',
  displayNamePlaceholder: 'যেমন: রহিম আহমেদ',
  sendOtp: 'ভেরিফিকেশন কোড পাঠান',
  verifyOtp: 'যাচাই করে এগিয়ে যান',
  otpTitle: '৬ সংখ্যার কোড লিখুন',
  otpSentTo: 'কোড পাঠানো হয়েছে',
  otpCodeLabel: 'ভেরিফিকেশন কোড',
  previewOtpNotice: 'প্রিভিউ এসএমএস কোড (লাইভ এসএমএসের জন্য .env-এ Twilio সেট করুন):',
  changeNumber: 'ফোন নম্বর পরিবর্তন করুন',
  recoverWithPin: 'রিকভারি পিন ব্যবহার করুন',
  recoveryPinLabel: 'রিকভারি পিন (৪–৮ সংখ্যা)',
  signInWithPin: 'পিন দিয়ে সাইন ইন করুন',
  navHome: 'হোম',
  navChats: 'চ্যাট',
  navCalls: 'কল',
  navContacts: 'কন্ট্যাক্টস',
  navGroups: 'গ্রুপ',
  navProfile: 'প্রোফাইল',
  navSettings: 'সেটিংস',
  searchPlaceholder: 'নাম, @ইউজারনেম বা +ফোন দিয়ে খুঁজুন...',
  scanQr: 'কিউআর কোড',
  syncContacts: 'কন্ট্যাক্টস',
  friendRequests: 'ফ্রেন্ড রিকোয়েস্ট',
  friendsTitle: 'আপনার বন্ধুরা',
  noFriendsYet: 'এখনো কোনো বন্ধু যোগ করা হয়নি',
  noFriendsHint:
    'যোগাযোগ করতে @ইউজারনেম, পূর্ণ ফোন নম্বর, কিউআর কোড বা কন্ট্যাক্ট সিঙ্ক ব্যবহার করুন।',
  audioCall: 'অডিও কল',
  videoCall: 'ভিডিও কল',
  message: 'মেসেজ',
  online: 'অনলাইন',
  offline: 'অফলাইন',
  incomingCall: 'ইনকামিং কল',
  outgoingCall: 'কল করা হচ্ছে...',
  accept: 'গ্রহণ করুন',
  reject: 'প্রত্যাখ্যান',
  endCall: 'কল শেষ করুন',
  mute: 'মিউট',
  unmute: 'আনমিউট',
  speaker: 'স্পিকার',
  cameraOn: 'ক্যামেরা চালু',
  cameraOff: 'ক্যামেরা বন্ধ',
  flipCamera: 'ক্যামেরা ঘোরান',
  connecting: 'সংযুক্ত হচ্ছে...',
  connected: 'সংযুক্ত',
  reconnecting: 'পুনরায় সংযুক্ত হচ্ছে...',
  dataSaverActive: 'ডেটা সেভার চালু',
  callAll: 'সব',
  callIncoming: 'ইনকামিং',
  callOutgoing: 'আউটগোয়িং',
  callMissed: 'মিসড',
  clearHistory: 'ইতিহাস মুছুন',
  noCallsYet: 'এখনো কোনো কল ইতিহাস নেই',
  callBack: 'আবার কল করুন',
  contactsTitle: 'কন্ট্যাক্টস ও অনুরোধ',
  searchResults: 'অনুসন্ধানের ফলাফল',
  sendRequest: 'বন্ধু যোগ করুন',
  requestSent: 'অনুরোধ পাঠানো হয়েছে',
  acceptRequest: 'গ্রহণ করুন',
  rejectRequest: 'প্রত্যাখ্যান',
  noRequests: 'কোনো অপেক্ষমাণ অনুরোধ নেই',
  contactsPermissionTitle: 'আপনার ফোনের কন্ট্যাক্টস থেকে বন্ধু খুঁজুন',
  contactsPermissionBody:
    'আপনার অনুমতিতে EASY CALL দেখে কোন নম্বরগুলো নিবন্ধিত। আপনার কন্ট্যাক্টস অন্য কারো কাছে প্রকাশ করা হয় না।',
  allowContactsSync: 'ফোন কন্ট্যাক্টস খুলুন',
  uploadVcf: '.vcf ফাইল আমদানি করুন',
  pasteNumbersHint: 'অথবা আন্তর্জাতিক ফরম্যাটে নম্বর লিখুন (প্রতি লাইনে একটি, যেমন +88017...)',
  findMatches: 'EASY CALL বন্ধু খুঁজুন',
  myQrCode: 'আমার কিউআর কোড',
  scanQrCode: 'কিউআর কোড স্ক্যান করুন',
  qrInstruction: 'বন্ধুরা আপনার ব্যক্তিগত কিউআর কোড স্ক্যান করে রিকোয়েস্ট পাঠাতে পারবেন।',
  enterQrManually: 'অথবা কিউআর আইডি লিখুন (যেমন EC-A1B2C3...)',
  lookupQr: 'ব্যক্তি খুঁজুন',
  profileTitle: 'আমার প্রোফাইল',
  editProfile: 'প্রোফাইল এডিট',
  uploadPhoto: 'ছবি আপলোড',
  changePhoto: 'ছবি পরিবর্তন',
  removePhoto: 'ছবি সরান',
  viewPhoto: 'বড় ছবি দেখুন',
  takePhoto: 'ক্যামেরা দিয়ে ছবি তুলুন',
  chooseFromGallery: 'গ্যালারি থেকে বাছুন',
  cropPhotoTitle: 'প্রোফাইল ছবি ক্রপ ও ঠিক করুন',
  savePhoto: 'ছবি সেভ করুন',
  zoomLabel: 'জুম',
  dragToReposition: 'বৃত্তের মাঝখানে রাখতে ছবি টেনে সরান',
  bioLabel: 'পরিচিতি',
  aboutLabel: 'পরিচিতি (About)',
  statusLabel: 'বর্তমান স্ট্যাটাস',
  statusPlaceholder: 'এই মুহূর্তে কী করছেন?',
  quickStatuses: 'দ্রুত স্ট্যাটাস',
  clearStatus: 'মুছুন',
  usernameLabel: 'ইউজারনেম',
  usernameHint: '৩–২৪ অক্ষর: ইংরেজি অক্ষর, সংখ্যা ও একক আন্ডারস্কোর (_)',
  usernameChecking: 'যাচাই করা হচ্ছে...',
  usernameAvailable: 'ইউজারনেমটি পাওয়া যাচ্ছে',
  memberSince: 'সদস্য হয়েছেন',
  publicProfilePreview: 'পাবলিক প্রোফাইল প্রিভিউ',
  publicPreviewHint: 'আপনার প্রাইভেসি নিয়ম অনুযায়ী অন্যরা আপনার প্রোফাইল কেমন দেখবে তা দেখুন।',
  copyUsername: '@ইউজারনেম কপি',
  copyProfileLink: 'প্রোফাইল লিংক কপি',
  shareProfile: 'প্রোফাইল শেয়ার',
  copiedNotice: 'কপি হয়েছে',
  saveProfile: 'পরিবর্তন সেভ করুন',
  savedNotice: 'সেভ হয়েছে',
  cancel: 'বাতিল',
  appearance: 'অ্যাপিয়ারেন্স ও থিম',
  appearanceSubtitle: 'থিম মোড, অ্যাকসেন্ট রঙ, ফন্ট সাইজ ও চ্যাট ওয়ালপেপার',
  themeMode: 'থিম মোড',
  systemTheme: 'সিস্টেম',
  lightMode: 'লাইট',
  darkMode: 'ডার্ক',
  accentColor: 'অ্যাকসেন্ট রঙ',
  accentSky: 'নীল আকাশ',
  accentTeal: 'ইজি টিল',
  accentIndigo: 'ইন্ডিগো',
  accentEmerald: 'সবুজ',
  accentRose: 'গোলাপী',
  fontSize: 'লেখার আকার',
  fontSmall: 'ছোট',
  fontMedium: 'মাঝারি',
  fontLarge: 'বড়',
  chatWallpaper: 'চ্যাট ওয়ালপেপার',
  uploadCustomWallpaper: 'কাস্টম ছবি আপলোড করুন',
  wallpaperDefault: 'ক্লাসিক',
  wallpaperOcean: 'সমুদ্র',
  wallpaperMint: 'মিন্ট',
  wallpaperLavender: 'ল্যাভেন্ডার',
  wallpaperSunset: 'সূর্যাস্ত',
  wallpaperGraphite: 'গ্রাফাইট',
  language: 'ভাষা',
  languageSubtitle: 'অ্যাপ প্রদর্শনের পছন্দের ভাষা নির্বাচন করুন',
  languageSavedNote: 'ইন্টারফেসের ভাষা সাথে সাথে বদলায়; মেসেজের মূল লেখা অপরিবর্তিত থাকে।',
  accountSettings: 'অ্যাকাউন্ট সেটিংস',
  accountInfo: 'অ্যাকাউন্টের তথ্য',
  registeredPhone: 'নিবন্ধিত ফোন নম্বর',
  phoneVerified: 'যাচাইকৃত ফোন',
  changePhoneNumber: 'ফোন নম্বর পরিবর্তন',
  emailAddress: 'ইমেইল ঠিকানা',
  addEmail: 'ইমেইল যোগ ও যাচাই',
  changeEmail: 'ইমেইল পরিবর্তন',
  removeEmail: 'ইমেইল সরান',
  verifyEmail: 'ইমেইল যাচাই',
  emailNotAdded: 'এখনো যোগ করা হয়নি',
  verifiedBadge: 'যাচাইকৃত',
  easyIdLabel: 'EASY CALL আইডি',
  accountStatusLabel: 'অ্যাকাউন্টের অবস্থা',
  accountStatusActive: 'সক্রিয়',
  securityPasscodePin: 'সিকিউরিটি, পাসকোড ও রিকভারি পিন',
  activeDevices: 'সক্রিয় ডিভাইসসমূহ',
  privacySettings: 'প্রাইভেসি সেটিংস',
  familyGuard: 'ফ্যামিলি গার্ড',
  smartNotifications: 'নোটিফিকেশন ও সতর্কতা',
  dataSaver: 'ডেটা সেভার',
  dataSaverDesc: 'দুর্বল ইন্টারনেটে ভিডিওর মান কমিয়ে অডিও স্পষ্ট রাখে।',
  privacySecurity: 'প্রাইভেসি ও নিরাপত্তা',
  discoverPhone: 'ফোন নম্বর দিয়ে আমাকে খুঁজতে দিন',
  discoverName: 'নাম দিয়ে আমাকে খুঁজতে দিন',
  showOnline: 'বন্ধুদের কাছে অনলাইন স্ট্যাটাস দেখান',
  setRecoveryPin: 'অ্যাকাউন্ট রিকভারি পিন সেট করুন (৪–৮ সংখ্যা)',
  blockedUsers: 'ব্লক করা ব্যবহারকারী',
  unblock: 'আনব্লক',
  blockUser: 'ব্লক',
  reportUser: 'রিপোর্ট',
  removeFriend: 'বন্ধু সরান',
  logout: 'সাইন আউট',
  logoutConfirmTitle: 'এই ডিভাইস থেকে সাইন আউট করবেন?',
  logoutConfirmBody:
    'আপনার চ্যাট, গ্রুপ, কন্ট্যাক্টস ও অন্যান্য লগইন করা ডিভাইস নিরাপদ থাকবে। যেকোনো সময় আবার লগইন করতে পারবেন।',
  confirmLogout: 'সাইন আউট করুন',
  deleteAccount: 'অ্যাকাউন্ট মুছুন',
  deleteAccountConfirm: 'স্থায়ীভাবে আপনার অ্যাকাউন্ট, ছবি ও কন্ট্যাক্টস মুছে ফেলবেন?',
  deleteAccountWarning:
    'এটি স্থায়ীভাবে আপনার প্রোফাইল, আপলোড, সেশন ও কন্ট্যাক্ট লিংক মুছে দেবে। আপনার থাকা গ্রুপের মালিকানা স্বয়ংক্রিয়ভাবে হস্তান্তর হবে।',
  typeDeleteConfirm: 'নিশ্চিত করতে DELETE লিখুন',
  reauthMethodLabel: 'মুছে ফেলার আগে পরিচয় যাচাই করুন',
  reauthOtpOption: 'ভেরিফিকেশন কোড (SMS)',
  reauthRecoveryPinOption: 'রিকভারি পিন',
  reauthAppPasscodeOption: 'অ্যাপ পাসকোড',
  sendDeleteOtp: 'ভেরিফিকেশন কোড পাঠান',
  deleteAccountPermanently: 'স্থায়ীভাবে অ্যাকাউন্ট মুছুন',
  notifications: 'নোটিফিকেশন',
  markAllRead: 'সব পঠিত চিহ্নিত করুন',
  noNotifications: 'এখনো কোনো নোটিফিকেশন নেই',
  typeMessage: 'বার্তা লিখুন...',
  send: 'পাঠান',
  shareImage: 'ছবি পাঠান',
  encryptionNote: 'TLS এবং WebRTC DTLS-SRTP মিডিয়া এনক্রিপশন দ্বারা সুরক্ষিত।',
  close: 'বন্ধ করুন',
  back: 'পেছনে',
  groupsTitle: 'গ্রুপসমূহ',
  createGroup: 'নতুন গ্রুপ',
  noGroupsYet: 'এখনো কোনো গ্রুপ নেই',
  noChatsYet: 'এখনো কোনো কথোপকথন নেই',
  offlineBanner: 'আপনি অফলাইনে আছেন। স্বয়ংক্রিয়ভাবে সংযোগ চেষ্টা চলছে...',
  hiddenChats: 'লুকানো চ্যাট',
  newChat: 'নতুন চ্যাট',
};

const AR: Record<TranslationKeys, string> = {
  appName: 'EASY CALL',
  tagline: 'عالم واحد. تواصل واحد.',
  freePolicyBadge: 'مجاني 100% عالمياً · بدون إعلانات · بدون اشتراكات',
  welcomeTitle: 'مكالمات سهلة وواضحة مع أحبائك.',
  welcomeSubtitle:
    'مصمم لكل بلد ولكل لغة ولكل جيل. فقط الأصدقاء المعتمدون يمكنهم الاتصال بك أو مراسلتك.',
  chooseLanguage: 'اللغة',
  detectedCountry: 'الدولة المكتشفة',
  selectCountry: 'الدولة',
  phoneNumberLabel: 'رقم الهاتف المحمول',
  phoneNumberPlaceholder: 'أدخل الرقم بدون صفر في البداية',
  displayNameLabel: 'الاسم (اختياري)',
  displayNamePlaceholder: 'مثال: أحمد علي',
  sendOtp: 'إرسال رمز التحقق',
  verifyOtp: 'تحقق وتابع',
  otpTitle: 'أدخل الرمز المكون من 6 أرقام',
  otpSentTo: 'تم إرسال الرمز إلى',
  otpCodeLabel: 'رمز التحقق',
  previewOtpNotice: 'رمز التحقق التجريبي (أضف Twilio في .env للرسائل الفعلية):',
  changeNumber: 'تغيير رقم الهاتف',
  recoverWithPin: 'استخدام رمز الاسترداد بدلاً من ذلك',
  recoveryPinLabel: 'رمز الاسترداد (4–8 أرقام)',
  signInWithPin: 'تسجيل الدخول بالرمز',
  navHome: 'الرئيسية',
  navChats: 'الدردشات',
  navCalls: 'المكالمات',
  navContacts: 'جهات الاتصال',
  navGroups: 'المجموعات',
  navProfile: 'الملف',
  navSettings: 'الإعدادات',
  searchPlaceholder: 'ابحث بالاسم أو @المعرف أو +الهاتف...',
  scanQr: 'رمز QR',
  syncContacts: 'جهات الاتصال',
  friendRequests: 'طلبات الصداقة',
  friendsTitle: 'الأصدقاء',
  noFriendsYet: 'لا يوجد أصدقاء بعد',
  noFriendsHint:
    'ابحث عبر @اسم المستخدم أو رقم الهاتف الكامل أو امسح رمز QR للتواصل.',
  audioCall: 'مكالمة صوتية',
  videoCall: 'مكالمة فيديو',
  message: 'رسالة',
  online: 'متصل',
  offline: 'غير متصل',
  incomingCall: 'مكالمة واردة',
  outgoingCall: 'جارٍ الاتصال...',
  accept: 'قبول',
  reject: 'رفض',
  endCall: 'إنهاء المكالمة',
  mute: 'كتم الصوت',
  unmute: 'إلغاء الكتم',
  speaker: 'مكبر الصوت',
  cameraOn: 'تشغيل الكاميرا',
  cameraOff: 'إيقاف الكاميرا',
  flipCamera: 'تبديل الكاميرا',
  connecting: 'جارٍ الاتصال...',
  connected: 'متصل',
  reconnecting: 'إعادة الاتصال...',
  dataSaverActive: 'توفير البيانات مفعل',
  callAll: 'الكل',
  callIncoming: 'الواردة',
  callOutgoing: 'الصادرة',
  callMissed: 'الفائتة',
  clearHistory: 'مسح السجل',
  noCallsYet: 'لا يوجد سجل مكالمات بعد',
  callBack: 'إعادة الاتصال',
  contactsTitle: 'جهات الاتصال والطلبات',
  searchResults: 'نتائج البحث',
  sendRequest: 'إضافة صديق',
  requestSent: 'تم إرسال الطلب',
  acceptRequest: 'قبول',
  rejectRequest: 'رفض',
  noRequests: 'لا توجد طلبات صداقة معلقة',
  contactsPermissionTitle: 'اعثر على أصدقائك من جهات اتصال الهاتف',
  contactsPermissionBody:
    'بإذنك، يتحقق EASY CALL من الأرقام المسجلة فقط دون كشف جهات اتصالك للآخرين.',
  allowContactsSync: 'فتح جهات اتصال الهاتف',
  uploadVcf: 'استيراد ملف .vcf',
  pasteNumbersHint: 'أو أدخل الأرقام الدولية الكاملة (رقم في كل سطر، مثال +2010...)',
  findMatches: 'البحث عن أصدقاء EASY CALL',
  myQrCode: 'رمز QR الخاص بي',
  scanQrCode: 'مسح رمز QR',
  qrInstruction: 'يمكن للأصدقاء مسح رمز QR الخاص بك لإرسال طلب صداقة.',
  enterQrManually: 'أو أدخل معرف QR يدوياً (مثال EC-A1B2C3...)',
  lookupQr: 'بحث عن الشخص',
  profileTitle: 'ملفي الشخصي',
  editProfile: 'تعديل الملف',
  uploadPhoto: 'رفع صورة',
  changePhoto: 'تغيير الصورة',
  removePhoto: 'إزالة الصورة',
  viewPhoto: 'عرض الصورة كاملة',
  takePhoto: 'التقاط صورة بالكاميرا',
  chooseFromGallery: 'الاختيار من المعرض',
  cropPhotoTitle: 'ضبط وقص الصورة الشخصية',
  savePhoto: 'اعتماد الصورة',
  zoomLabel: 'التكبير',
  dragToReposition: 'اسحب الصورة لتوسيط وجهك داخل الدائرة',
  bioLabel: 'نبذة عني',
  aboutLabel: 'النبذة (About)',
  statusLabel: 'الحالة الحالية',
  statusPlaceholder: 'بماذا تنشغل الآن؟',
  quickStatuses: 'حالات سريعة',
  clearStatus: 'مسح',
  usernameLabel: 'اسم المستخدم',
  usernameHint: '3–24 حرفاً: أحرف إنجليزية وأرقام وشرطة سفلية واحدة (_)',
  usernameChecking: 'جارٍ التحقق من التوفر...',
  usernameAvailable: 'اسم المستخدم متاح',
  memberSince: 'عضو منذ',
  publicProfilePreview: 'معاينة الملف العام',
  publicPreviewHint: 'شاهد كيف يظهر ملفك للأصدقاء أو الآخرين حسب إعدادات الخصوصية.',
  copyUsername: 'نسخ @اسم المستخدم',
  copyProfileLink: 'نسخ رابط الملف',
  shareProfile: 'مشاركة الملف',
  copiedNotice: 'تم النسخ',
  saveProfile: 'حفظ التغييرات',
  savedNotice: 'تم الحفظ',
  cancel: 'إلغاء',
  appearance: 'المظهر والسمات',
  appearanceSubtitle: 'الوضع الليلي، اللون الرئيسي، حجم الخط وخلفية الدردشة',
  themeMode: 'وضع السمة',
  systemTheme: 'النظام',
  lightMode: 'فاتح',
  darkMode: 'داكن',
  accentColor: 'اللون المميز',
  accentSky: 'أزرق سماوي',
  accentTeal: 'تركواز',
  accentIndigo: 'نيلي',
  accentEmerald: 'زمردي',
  accentRose: 'وردي',
  fontSize: 'حجم النص',
  fontSmall: 'صغير',
  fontMedium: 'متوسط',
  fontLarge: 'كبير',
  chatWallpaper: 'خلفية الدردشة',
  uploadCustomWallpaper: 'رفع صورة كخلفية',
  wallpaperDefault: 'كلاسيكي',
  wallpaperOcean: 'ضباب المحيط',
  wallpaperMint: 'نعناع هادئ',
  wallpaperLavender: 'لافندر',
  wallpaperSunset: 'غروب دافئ',
  wallpaperGraphite: 'جرافيت',
  language: 'اللغة',
  languageSubtitle: 'اختر لغة واجهة التطبيق المفضلة',
  languageSavedNote: 'تتغير نصوص الواجهة فوراً؛ وتبقى نصوص الرسائل كما أُرسلت.',
  accountSettings: 'إعدادات الحساب',
  accountInfo: 'معلومات الحساب',
  registeredPhone: 'رقم الهاتف المسجل',
  phoneVerified: 'هاتف موثق',
  changePhoneNumber: 'تغيير رقم الهاتف',
  emailAddress: 'البريد الإلكتروني',
  addEmail: 'إضافة وتوثيق بريد',
  changeEmail: 'تغيير البريد',
  removeEmail: 'إزالة البريد',
  verifyEmail: 'توثيق البريد',
  emailNotAdded: 'غير مضاف بعد',
  verifiedBadge: 'موثق',
  easyIdLabel: 'معرف EASY CALL',
  accountStatusLabel: 'حالة الحساب',
  accountStatusActive: 'نشط',
  securityPasscodePin: 'الأمان وقفل التطبيق ورمز الاسترداد',
  activeDevices: 'الأجهزة النشطة',
  privacySettings: 'إعدادات الخصوصية',
  familyGuard: 'حماية العائلة',
  smartNotifications: 'الإشعارات والتنبيهات',
  dataSaver: 'توفير البيانات',
  dataSaverDesc: 'يقلل جودة الفيديو ويحسن الصوت عند ضعف الإنترنت.',
  privacySecurity: 'الخصوصية والأمان',
  discoverPhone: 'السماح بالعثور علي عبر رقم الهاتف الكامل',
  discoverName: 'السماح بالعثور علي عبر الاسم',
  showOnline: 'إظهار حالة الاتصال للأصدقاء',
  setRecoveryPin: 'تعيين رمز استرداد الحساب (4–8 أرقام)',
  blockedUsers: 'المستخدمون المحظورون',
  unblock: 'إلغاء الحظر',
  blockUser: 'حظر',
  reportUser: 'إبلاغ',
  removeFriend: 'إزالة الصديق',
  logout: 'تسجيل الخروج',
  logoutConfirmTitle: 'تسجيل الخروج من هذا الجهاز؟',
  logoutConfirmBody:
    'ستبقى محادثاتك ومجموعاتك وجهات اتصالك وأجهزتك الأخرى محفوظة بأمان. يمكنك الدخول مجدداً في أي وقت.',
  confirmLogout: 'تسجيل الخروج',
  deleteAccount: 'حذف الحساب',
  deleteAccountConfirm: 'هل تريد حذف حسابك وصورتك وجهات اتصالك نهائياً؟',
  deleteAccountWarning:
    'سيتم حذف ملفك وملفاتك وجلساتك نهائياً. ستنتقل ملكية المجموعات المتبقية تلقائياً لعضو آخر.',
  typeDeleteConfirm: 'اكتب DELETE للتأكيد',
  reauthMethodLabel: 'تحقق من هويتك لإتمام الحذف',
  reauthOtpOption: 'رمز التحقق (SMS)',
  reauthRecoveryPinOption: 'رمز الاسترداد',
  reauthAppPasscodeOption: 'رمز قفل التطبيق',
  sendDeleteOtp: 'إرسال رمز التحقق',
  deleteAccountPermanently: 'حذف الحساب نهائياً',
  notifications: 'الإشعارات',
  markAllRead: 'تحديد الكل كمقروء',
  noNotifications: 'لا توجد إشعارات بعد',
  typeMessage: 'اكتب رسالة...',
  send: 'إرسال',
  shareImage: 'مشاركة صورة',
  encryptionNote: 'محمي بتشفير TLS و WebRTC DTLS-SRTP.',
  close: 'إغلاق',
  back: 'رجوع',
  groupsTitle: 'المجموعات',
  createGroup: 'مجموعة جديدة',
  noGroupsYet: 'لا توجد مجموعات بعد',
  noChatsYet: 'لا توجد محادثات بعد',
  offlineBanner: 'يبدو أنك غير متصل. جارٍ إعادة الاتصال تلقائياً...',
  hiddenChats: 'الدردشات المخفية',
  newChat: 'دردشة جديدة',
};

const TRANSLATIONS: Record<string, Partial<Record<TranslationKeys, string>>> = {
  en: EN,
  bn: BN,
  ar: AR,
};

export function normalizeSupportedLanguage(code: string | null | undefined): 'en' | 'bn' | 'ar' {
  if (!code) return 'en';
  const base = code.trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'bn') return 'bn';
  if (base === 'ar') return 'ar';
  return 'en';
}

export function detectDeviceLanguage(): string {
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return normalizeSupportedLanguage(navigator.language);
  }
  return 'en';
}

export function getLanguageMeta(code: string): LanguageOption {
  const norm = normalizeSupportedLanguage(code);
  return SUPPORTED_LANGUAGES.find((l) => l.code === norm) || SUPPORTED_LANGUAGES[0];
}

export function translate(lang: string, key: TranslationKeys): string {
  const norm = normalizeSupportedLanguage(lang);
  const dict = TRANSLATIONS[norm] || EN;
  return dict[key] ?? EN[key];
}
