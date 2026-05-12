import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Compass, 
  LayoutDashboard,
  Map as MapIcon, 
  Users, 
  User as UserIcon, 
  Bell, 
  Gift, 
  Zap, 
  Flame, 
  ChevronRight, 
  Terminal, 
  Footprints, 
  Flag, 
  ArrowRight, 
  Sparkles, 
  Leaf,
  Briefcase,
  Trophy,
  Mountain,
  LogOut,
  LogIn,
  Camera,
  Image as ImageIcon,
  Heart,
  MessageSquare,
  Share2,
  UserPlus,
  PlusCircle,
  X,
  Trash2,
  Send,
  Mail,
  Copy,
  Download
} from 'lucide-react';
import { cn } from './lib/utils';
import { 
  auth, 
  db, 
  signInWithPopup, 
  googleProvider, 
  signOut, 
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  doc, 
  setDoc, 
  getDoc, 
  onSnapshot, 
  collection, 
  query, 
  where, 
  addDoc, 
  updateDoc,
  getDocs,
  writeBatch,
  orderBy,
  deleteDoc,
  Timestamp
} from './firebase';

// --- Error Handling ---
enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: any;
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

// --- Types ---
type View = 'landing' | 'create' | 'dashboard' | 'success' | 'dreams' | 'friends' | 'profile' | 'friend-detail' | 'feed' | 'badges' | 'settings' | 'chat' | 'chats';

interface Post {
  id: string;
  uid: string;
  userName: string;
  userAvatar: string;
  content: string;
  image?: string;
  file?: { name: string, url: string };
  audio?: string;
  timestamp: string;
  likes: string[]; // array of uids
}

interface PostComment {
  id: string;
  uid: string;
  userName: string;
  userAvatar: string;
  content: string;
  timestamp: string;
}

/** Firestore doc ~1MiB; base64 photos often exceed this — compress before write. */
const MAX_FIRESTORE_FIELD_CHARS = 750_000;

async function compressImageDataUrl(dataUrl: string, maxWidth = 1280, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        let w = img.width;
        let h = img.height;
        if (w > maxWidth) {
          h = (h * maxWidth) / w;
          w = maxWidth;
        }
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error('Could not load image'));
    img.src = dataUrl;
  });
}

function getShareBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  return `${window.location.origin}${window.location.pathname}`;
}

/** 优先 Web Share（系统分享面板）；否则复制文案+链接，便于微信、QQ 粘贴 */
async function shareOrCopyLink(opts: { title: string; text: string; url?: string }): Promise<void> {
  const url = opts.url ?? getShareBaseUrl();
  const body = [opts.text.trim(), url].filter(Boolean).join('\n\n');

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: opts.title, text: body, url });
      return;
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return;
    }
  }

  try {
    await navigator.clipboard.writeText(body);
    window.alert('已复制到剪贴板。\n\n可打开微信、QQ 等，长按输入框粘贴发送给好友。');
  } catch {
    window.prompt('请手动复制以下链接：', url);
  }
}

/** 保存 base64 图片为文件（部分浏览器）；否则新开标签页长按保存 */
function saveMomentImage(dataUrl: string, baseName: string): void {
  try {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${baseName.replace(/[^\w\u4e00-\u9fa5-]/g, '_').slice(0, 40) || 'moment'}.jpg`;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    window.open(dataUrl, '_blank', 'noopener,noreferrer');
    window.alert('若未自动下载，请在新开页面长按图片选择「保存图片」。');
  }
}

interface UserProfile {
  uid: string;
  name: string;
  email: string;
  avatar: string;
  level: number;
  streak: number;
  journeys: number;
  habits: number;
  badges: number;
  lastCheckIn?: string;
  virtualAvatar?: string;
  visitors?: Visitor[];
  notifications?: Notification[];
  settings?: PrivacySettings;
  telegramChatId?: string;
  showcasedDreamId?: string;
}

interface Visitor {
  uid: string;
  name: string;
  avatar: string;
  timestamp: string;
}

interface Notification {
  id: string;
  type: 'gift' | 'completion' | 'visit' | 'follow' | 'message';
  fromName: string;
  fromUid: string;
  timestamp: string;
  read: boolean;
  giftType?: string;
  dreamTitle?: string;
}

interface PrivacySettings {
  searchable: boolean;
  visibility: 'public' | 'friends' | 'private';
  showFriends: boolean;
  emailMessageNotifications?: boolean;
}

interface Friend {
  friendUid: string;
  addedAt: string;
}

interface Message {
  id: string;
  senderId: string;
  receiverId: string;
  content: string;
  timestamp: string;
  read: boolean;
}

interface Reflection {
  id: string;
  dreamId: string;
  dreamTitle?: string;
  reflection: string;
  createdAt: string;
  timestamp?: string;
  content?: string;
  text?: string;
}

interface Dream {
  id: string;
  uid: string;
  title: string;
  progress: number;
  icon: string;
  color: string;
  createdAt: string;
  difficulty?: 'easy' | 'medium' | 'difficult';
  habit: string;
  targetDays?: number;
  dailyProgressIncrement?: number;
  dailyStepGoal?: number;
  lastCheckIn?: string;
  totalDistance?: number;
}

// --- Helpers ---
const DEFAULT_TARGET_DAYS = 30;
const DAILY_STEPS_BASELINE: Record<'easy' | 'medium' | 'difficult', number> = {
  easy: 6000,
  medium: 8000,
  difficult: 10000,
};
const DEFAULT_DIFFICULTY: 'easy' | 'medium' | 'difficult' = 'medium';

const normalizeTargetDays = (days?: number) => {
  if (typeof days !== 'number' || !Number.isFinite(days)) return DEFAULT_TARGET_DAYS;
  return Math.max(1, Math.round(days));
};

const normalizeDailyProgressIncrement = (value?: number, fallbackTargetDays?: number) => {
  if (typeof value === 'number' && !Number.isNaN(value)) {
    return Math.min(100, Math.max(0.5, Number(value.toFixed(1))));
  }
  const days = normalizeTargetDays(fallbackTargetDays);
  return Math.min(100, Math.max(0.5, Number((100 / days).toFixed(1))));
};

const normalizeDailyStepGoal = (value?: number, targetDays?: number) => {
  const fallback = getDailyStepTarget(targetDays);
  if (!value || Number.isNaN(value)) return fallback;
  return Math.min(50000, Math.max(1000, Math.round(value)));
};

const getDreamDailyStepTarget = (dream: Pick<Dream, 'targetDays' | 'dailyStepGoal' | 'difficulty'>) =>
  normalizeDailyStepGoal(dream.dailyStepGoal, dream.targetDays);

const getDailyStepTarget = (targetDays?: number, difficulty: 'easy' | 'medium' | 'difficult' = DEFAULT_DIFFICULTY) => {
  const days = normalizeTargetDays(targetDays);
  return Math.max(1500, Math.round(DAILY_STEPS_BASELINE[difficulty] * (DEFAULT_TARGET_DAYS / days)));
};

const getProgressIncrement = (dream: Pick<Dream, 'targetDays' | 'dailyProgressIncrement'>) => {
  if (dream.dailyProgressIncrement && !Number.isNaN(dream.dailyProgressIncrement)) {
    return normalizeDailyProgressIncrement(dream.dailyProgressIncrement);
  }
  return normalizeDailyProgressIncrement(undefined, dream.targetDays);
};

const getReflectionContent = (item: Reflection) =>
  item.reflection || item.content || item.text || '';

const getReflectionCreatedAt = (item: Reflection) =>
  item.createdAt || item.timestamp || new Date(0).toISOString();

const getDreamDistance = (dream: Dream) => {
  // Deterministic "random" total distance based on dream ID if not present
  const seed = dream.id.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
  const total = dream.totalDistance || (100 + (seed % 400)); // 100 to 500 km
  return Math.round(total * (dream.progress / 100));
};

/** 对比时优先用好友档案里选择的展示梦想；否则匹配同名；再回退到进度最高 */
function pickFriendDreamForCompare(
  friendUid: string,
  friendsDreams: Dream[],
  activeDream: Dream | undefined,
  friendShowcasedDreamId?: string
): Dream | null {
  const list = friendsDreams.filter((d) => d.uid === friendUid);
  if (list.length === 0) return null;
  if (friendShowcasedDreamId) {
    const showcased = list.find((d) => d.id === friendShowcasedDreamId);
    if (showcased) return showcased;
  }
  if (activeDream?.title) {
    const same = list.find((d) => d.title === activeDream.title);
    if (same) return same;
  }
  return list.reduce((a, b) => (a.progress >= b.progress ? a : b));
}

const ProfileHeader = ({ profile, dreamsCount, onViewBadges }: { profile: UserProfile | null, dreamsCount: number, onViewBadges: () => void }) => (
  <div className="space-y-8">
    <div className="flex flex-col items-center space-y-4">
      <div className="relative">
        <div className="w-32 h-32 rounded-full border-4 border-primary p-1 shadow-xl">
          <img src={profile?.avatar || "https://picsum.photos/seed/avatar/200/200"} alt="Profile" className="w-full h-full rounded-full object-cover" referrerPolicy="no-referrer" />
        </div>
        <div className="absolute bottom-0 right-0 bg-tertiary-container p-2.5 rounded-full shadow-lg border-2 border-white">
          <Trophy className="w-5 h-5 text-on-tertiary-container fill-current" />
        </div>
      </div>
      <div className="text-center">
        <h2 className="text-3xl font-bold font-headline tracking-tight">{profile?.name || "Explorer"}</h2>
        <p className="text-on-surface-variant font-medium">Level {profile?.level || 0} Navigator</p>
      </div>
    </div>

    <div className="grid grid-cols-3 gap-4">
      {[
        { label: 'Journeys', value: dreamsCount, icon: MapIcon, color: 'text-primary', onClick: undefined },
        { label: 'Habits', value: profile?.habits || 0, icon: Zap, color: 'text-tertiary', onClick: undefined },
        { 
          label: 'Badges', 
          value: Math.floor(((profile?.habits || 0) / 5) * ((profile?.streak || 0) >= 100 ? 1.2 : 1)), 
          icon: Trophy, 
          color: 'text-secondary',
          onClick: onViewBadges
        },
      ].map((stat, i) => (
        <div 
          key={i} 
          onClick={stat.onClick}
          className={cn(
            "bg-surface-container-lowest p-5 rounded-2xl text-center shadow-sm border border-surface-container transition-all",
            stat.onClick ? "cursor-pointer hover:scale-105 hover:border-primary/30 active:scale-95" : ""
          )}
        >
          <stat.icon className={cn("w-6 h-6 mx-auto mb-2", stat.color)} />
          <p className="text-2xl font-black tracking-tight">{stat.value}</p>
          <p className="text-[10px] uppercase font-black tracking-widest text-on-surface-variant">{stat.label}</p>
        </div>
      ))}
    </div>
  </div>
);

const DreamsView = ({ profile, dreams, onAddDream, onCheckIn, onSelectDream }: { profile: UserProfile | null, dreams: Dream[], onAddDream: () => void, onCheckIn: (dreamId: string, reflection: string) => void, onSelectDream: (dream: Dream) => void }) => {
  const [selectedDreamForCheckIn, setSelectedDreamForCheckIn] = useState<Dream | null>(null);
  const [reflection, setReflection] = useState('');

  const canCheckIn = (dream: Dream) => {
    if (!dream.lastCheckIn) return true;
    const last = new Date(dream.lastCheckIn);
    const now = new Date();
    return last.toDateString() !== now.toDateString();
  };

  return (
    <main className="pt-24 pb-32 px-6 max-w-2xl mx-auto space-y-8">
      <header className="text-center space-y-4">
        <div className="flex justify-center gap-2">
          <button
            type="button"
            onClick={() =>
              void shareOrCopyLink({
                title: '我的梦想 · Dream Journey',
                text:
                  `${profile?.name || '我'} 的梦想清单：\n` +
                  (dreams.length
                    ? dreams.map((d) => `· ${d.title}（进度 ${d.progress}%）习惯：${d.habit}`).join('\n')
                    : '（暂无梦想，来 Dream Journey 一起打卡）'),
                url: `${getShareBaseUrl()}#dreams`,
              })
            }
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 text-primary text-sm font-bold hover:bg-primary/20 transition-colors"
          >
            <Share2 className="w-4 h-4" />
            分享梦想清单
          </button>
        </div>
        <h2 className="text-3xl font-extrabold text-primary font-headline">My Dreams</h2>
        <p className="text-on-surface-variant">The destinations you're working towards.</p>
      </header>
      <div className="space-y-4">
        {dreams.length > 0 ? dreams.map((dream) => (
          <div key={dream.id} className="bg-surface-container-lowest p-6 rounded-3xl shadow-sm border border-surface-container space-y-4">
            <div className="flex items-center gap-6 cursor-pointer" onClick={() => onSelectDream(dream)}>
              <div className={cn("w-14 h-14 rounded-2xl flex items-center justify-center", dream.color)}>
                <Sparkles className="w-7 h-7" />
              </div>
              <div className="flex-grow">
                <div className="flex justify-between items-center mb-1">
                  <h3 className="font-bold text-lg font-headline">{dream.title}</h3>
                  <span className="text-[10px] font-black uppercase tracking-widest text-on-surface-variant bg-surface-container px-2 py-0.5 rounded-full">
                    {normalizeTargetDays(dream.targetDays)}-day plan
                  </span>
                </div>
                <p className="text-xs text-on-surface-variant font-medium">Habit: {dream.habit}</p>
                <p className="text-xs text-on-surface-variant">
                  ~{normalizeTargetDays(dream.targetDays)} days · +{getProgressIncrement(dream)}%/check-in · {getDreamDailyStepTarget(dream).toLocaleString()} steps/day
                </p>
                <div className="mt-2 h-2 w-full bg-surface-container-high rounded-full overflow-hidden">
                  <div className="h-full bg-primary transition-all duration-1000" style={{ width: `${dream.progress}%` }} />
                </div>
              </div>
              <span className="font-bold text-primary">{dream.progress}%</span>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button 
                disabled={!canCheckIn(dream)}
                onClick={() => setSelectedDreamForCheckIn(dream)}
                className={cn(
                  "px-4 py-2 rounded-full text-xs font-bold transition-all flex items-center gap-2",
                  canCheckIn(dream) 
                    ? "bg-primary text-on-primary hover:bg-primary-dim" 
                    : "bg-surface-container-highest text-on-surface-variant opacity-50"
                )}
              >
                <Footprints className="w-4 h-4" />
                {canCheckIn(dream) ? "Check-in" : "Done Today"}
              </button>
            </div>
          </div>
        )) : (
          <div className="text-center py-12 bg-surface-container-low rounded-xl">
            <p className="text-on-surface-variant">No dreams yet. Start by adding one!</p>
          </div>
        )}
      </div>
      <button 
        onClick={onAddDream}
        className="w-full py-4 rounded-full border-2 border-dashed border-primary/30 text-primary font-bold hover:bg-primary/5 transition-colors flex items-center justify-center gap-2"
      >
        <Sparkles className="w-5 h-5" />
        Add New Dream
      </button>

      <AnimatePresence>
        {selectedDreamForCheckIn && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-on-surface/20 backdrop-blur-sm">
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-surface rounded-3xl p-8 w-full max-w-md shadow-2xl space-y-6"
            >
              <h3 className="text-2xl font-bold font-headline">Check-in: {selectedDreamForCheckIn.title}</h3>
              <div className="space-y-4">
                <label className="block text-sm font-bold uppercase tracking-widest text-on-surface-variant">How do you feel today?</label>
                <textarea 
                  value={reflection}
                  onChange={(e) => setReflection(e.target.value)}
                  placeholder="Progress report..."
                  className="w-full p-4 bg-surface-container-low rounded-2xl border-none focus:ring-2 focus:ring-primary/20 min-h-[100px]"
                />
              </div>
              <div className="flex gap-4">
                <button 
                  onClick={() => setSelectedDreamForCheckIn(null)}
                  className="flex-1 py-3 bg-surface-container-highest rounded-full font-bold"
                >
                  Cancel
                </button>
                <button 
                  onClick={() => {
                    onCheckIn(selectedDreamForCheckIn.id, reflection);
                    setSelectedDreamForCheckIn(null);
                    setReflection('');
                  }}
                  className="flex-1 py-3 bg-primary text-on-primary rounded-full font-bold"
                >
                  Confirm
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </main>
  );
};

const FriendsView = ({ users, friends, onFollow, onSelectFriend, onStartChat }: { 
  users: UserProfile[], 
  friends: string[], 
  onFollow: (uid: string) => void, 
  onSelectFriend: (user: UserProfile) => void,
  onStartChat: (user: UserProfile) => void
}) => {
  const [search, setSearch] = useState('');
  
  const filteredUsers = users
    .filter(u => u.uid !== auth.currentUser?.uid)
    .filter(u => 
      u.name.toLowerCase().includes(search.toLowerCase()) || 
      u.email.toLowerCase().includes(search.toLowerCase())
    );

  return (
    <main className="pt-24 pb-32 px-6 max-w-2xl mx-auto space-y-8">
      <header className="text-center space-y-4">
        <h2 className="text-3xl font-extrabold text-primary font-headline tracking-tight">Fellow Explorers</h2>
        <p className="text-on-surface-variant leading-relaxed">Connect with other dreamers and see their progress.</p>
        
        <div className="relative mt-6">
          <div className="absolute inset-y-0 left-4 flex items-center pointer-events-none">
            <Users className="w-5 h-5 text-outline" />
          </div>
          <input 
            type="text"
            placeholder="Search by name or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-12 pr-4 py-4 bg-surface-container-low rounded-2xl border-2 border-transparent focus:border-primary/30 focus:bg-white transition-all outline-none font-medium shadow-sm"
          />
        </div>
      </header>

      <div className="space-y-4">
        {friends.length > 0 && (
          <div className="space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-[0.2em] text-primary px-2">My Friends</h3>
            {users.filter(u => friends.includes(u.uid)).map((friend) => (
              <motion.div 
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                key={`friend-${friend.uid}`} 
                className="bg-primary/5 p-5 rounded-2xl shadow-sm flex items-center gap-4 cursor-pointer hover:bg-primary/10 transition-all border border-primary/20 group"
                onClick={() => onSelectFriend(friend)}
              >
                <img src={friend.avatar} alt={friend.name} className="w-14 h-14 rounded-full object-cover shadow-sm border-2 border-primary/30" referrerPolicy="no-referrer" />
                <div className="flex-grow">
                  <h3 className="font-bold text-lg text-primary">{friend.name}</h3>
                  <p className="text-xs text-on-surface-variant font-medium">Level {friend.level} Navigator</p>
                </div>
                <div className="flex items-center gap-3">
                  <button 
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onStartChat(friend);
                    }}
                    className="p-2.5 rounded-full transition-all active:scale-90 bg-primary/10 text-primary hover:bg-primary/20"
                    title="Chat"
                  >
                    <MessageSquare className="w-4 h-4" />
                  </button>
                  <div className="flex items-center gap-1 bg-tertiary/10 text-tertiary px-3 py-1.5 rounded-full text-xs font-bold">
                    <Flame className="w-3.5 h-3.5 fill-current" />
                    {friend.streak}
                  </div>
                  <ChevronRight className="w-5 h-5 text-primary" />
                </div>
              </motion.div>
            ))}
          </div>
        )}

        <h3 className="text-sm font-bold uppercase tracking-[0.2em] text-on-surface-variant px-2 mt-8">Discover Explorers</h3>
        {filteredUsers.filter(u => !friends.includes(u.uid)).length > 0 ? (
          filteredUsers.filter(u => !friends.includes(u.uid)).map((friend) => (
            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              key={friend.uid} 
              className="bg-surface-container-lowest p-5 rounded-2xl shadow-sm flex items-center gap-4 cursor-pointer hover:bg-primary/5 transition-all border border-surface-container hover:border-primary/20 group"
              onClick={() => onSelectFriend(friend)}
            >
              <div className="relative">
                <img src={friend.avatar} alt={friend.name} className="w-14 h-14 rounded-full object-cover shadow-sm" referrerPolicy="no-referrer" />
                {friends.includes(friend.uid) && (
                  <div className="absolute -top-1 -right-1 bg-primary text-on-primary p-1 rounded-full shadow-sm">
                    <Sparkles className="w-3 h-3 fill-current" />
                  </div>
                )}
              </div>
              <div className="flex-grow">
                <h3 className="font-bold text-lg group-hover:text-primary transition-colors">{friend.name}</h3>
                <p className="text-xs text-on-surface-variant font-medium">Level {friend.level} Navigator</p>
              </div>
              <div className="flex items-center gap-2 flex-wrap justify-end">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onStartChat(friend);
                  }}
                  className="p-2.5 rounded-full bg-primary/10 text-primary hover:bg-primary/20 transition-all active:scale-95"
                  title="私信"
                >
                  <MessageSquare className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-1 bg-tertiary/10 text-tertiary px-3 py-1.5 rounded-full text-xs font-bold">
                  <Flame className="w-3.5 h-3.5 fill-current" />
                  {friend.streak}
                </div>
                <button 
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onFollow(friend.uid);
                  }}
                  className={cn(
                    "px-5 py-2 rounded-full text-xs font-bold transition-all shadow-sm active:scale-95",
                    friends.includes(friend.uid)
                      ? "bg-surface-container-highest text-on-surface-variant hover:bg-error/10 hover:text-error"
                      : "bg-primary text-on-primary hover:bg-primary-dim hover:shadow-md"
                  )}
                >
                  {friends.includes(friend.uid) ? "Following" : "Follow"}
                </button>
              </div>
            </motion.div>
          ))
        ) : (
          <div className="text-center py-20 bg-surface-container-low rounded-3xl border-2 border-dashed border-surface-container">
            <Users className="w-12 h-12 text-outline mx-auto mb-4 opacity-20" />
            <p className="text-on-surface-variant font-medium">No explorers found matching "{search}"</p>
          </div>
        )}
      </div>
    </main>
  );
};

const FriendDetailView = ({ friend, dreams, friendFriends, allUsers, friendPosts, momentsBlocked, viewerProfile, onBack, onSendGift, onSelectFriend, onStartChat, onLikePost, onAddComment }: { 
  friend: UserProfile, 
  dreams: Dream[], 
  friendFriends: string[],
  allUsers: UserProfile[],
  friendPosts: Post[],
  momentsBlocked: 'private' | 'friends_only' | null,
  viewerProfile: UserProfile | null,
  onBack: () => void, 
  onSendGift: (giftType: string) => void,
  onSelectFriend: (user: UserProfile) => void,
  onStartChat: () => void,
  onLikePost: (postId: string) => void,
  onAddComment: (postId: string, text: string) => void | Promise<void>,
}) => {
  const activeDream = dreams.find((d) => d.id === friend.showcasedDreamId) || dreams[0];
  const [showGifts, setShowGifts] = useState(false);
  const [sentGift, setSentGift] = useState<string | null>(null);
  const [commentsOpenFor, setCommentsOpenFor] = useState<string | null>(null);

  const gifts = [
    { id: 'coffee', label: 'Coffee', icon: '☕' },
    { id: 'medal', label: 'Medal', icon: '🏅' },
    { id: 'star', label: 'Star', icon: '⭐' },
    { id: 'heart', label: 'Heart', icon: '❤️' },
  ];

  const handleSendGift = (gift: string) => {
    onSendGift(gift);
    setSentGift(gift);
    setShowGifts(false);
    setTimeout(() => setSentGift(null), 3000);
  };

  const friendUsersOnList = allUsers.filter((u) => friendFriends.includes(u.uid));

  return (
    <main className="pt-24 pb-32 px-6 max-w-2xl mx-auto space-y-8">
      <button onClick={onBack} className="flex items-center gap-2 text-primary font-bold mb-4">
        <ChevronRight className="w-5 h-5 rotate-180" />
        Back to Explorers
      </button>

      <ProfileHeader profile={friend} dreamsCount={dreams.length} onViewBadges={() => {}} />

      <section className="space-y-4">
        <h3 className="text-lg font-bold font-headline text-primary">Current Journey</h3>
        {activeDream ? (
          <div className="bg-surface-container-lowest p-6 rounded-lg shadow-sm space-y-4">
            <div className="flex items-center gap-4">
              <div className={cn("w-12 h-12 rounded-xl flex items-center justify-center", activeDream.color)}>
                <Sparkles className="w-6 h-6" />
              </div>
              <div className="flex-grow">
                <div className="flex justify-between items-center">
                  <h4 className="font-bold">{activeDream.title}</h4>
                  <span className="text-[10px] font-black uppercase tracking-widest text-on-surface-variant">
                    {normalizeTargetDays(activeDream.targetDays)}-day plan
                  </span>
                </div>
                <p className="text-xs text-on-surface-variant">Progress: {activeDream.progress}%</p>
                <p className="text-xs text-on-surface-variant">
                  ~{normalizeTargetDays(activeDream.targetDays)} days · +{getProgressIncrement(activeDream)}%/check-in · {getDreamDailyStepTarget(activeDream).toLocaleString()} steps/day
                </p>
              </div>
            </div>
            <div className="h-3 w-full bg-surface-container-high rounded-full overflow-hidden">
              <div className="h-full bg-primary transition-all duration-1000" style={{ width: `${activeDream.progress}%` }} />
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm text-on-surface-variant">
                <Footprints className="w-4 h-4" />
                <span>{getDreamDistance(activeDream)}km traveled</span>
              </div>
              <button 
                onClick={() => setShowGifts(true)}
                className="text-xs font-bold text-tertiary flex items-center gap-1 hover:underline"
              >
                <Gift className="w-3 h-3" />
                Send Gift
              </button>
            </div>
          </div>
        ) : (
          <div className="text-center py-8 bg-surface-container-low rounded-xl">
            <p className="text-on-surface-variant">No active journey at the moment.</p>
          </div>
        )}
      </section>

      <section className="space-y-4">
        <h3 className="text-lg font-bold font-headline text-primary">{friend.name} 的 Moments</h3>
        {momentsBlocked === 'private' && (
          <p className="text-sm text-on-surface-variant py-4">对方未公开动态。</p>
        )}
        {momentsBlocked === 'friends_only' && (
          <p className="text-sm text-on-surface-variant py-4">对方动态仅对关注者可见，关注后即可查看。</p>
        )}
        {!momentsBlocked && friendPosts.length === 0 && (
          <p className="text-sm text-on-surface-variant py-4">暂无动态。</p>
        )}
        {!momentsBlocked && friendPosts.length > 0 && (
          <div className="space-y-6">
            {friendPosts.map((post) => {
              const latestAuthor = allUsers.find((u) => u.uid === post.uid);
              const displayName = latestAuthor?.name || post.userName;
              const displayAvatar = latestAuthor?.avatar || post.userAvatar;
              return (
              <div key={post.id} className="bg-surface-container-lowest rounded-3xl shadow-sm border border-surface-container overflow-hidden">
                <div className="p-4 flex items-center gap-3">
                  <img src={displayAvatar} alt={displayName} className="w-10 h-10 rounded-full object-cover" referrerPolicy="no-referrer" />
                  <div className="flex-grow min-w-0">
                    <p className="font-bold text-sm">{displayName}</p>
                    <p className="text-[10px] text-on-surface-variant">{new Date(post.timestamp).toLocaleString()}</p>
                  </div>
                </div>
                <div className="px-4 pb-4 space-y-4">
                  <p className="text-sm leading-relaxed">{post.content}</p>
                  {post.image && (
                    <div className="rounded-2xl overflow-hidden border border-surface-container space-y-2">
                      <img src={post.image} alt="Post" className="w-full h-auto" referrerPolicy="no-referrer" />
                      {post.image.startsWith('data:') ? (
                        <button
                          type="button"
                          onClick={() => saveMomentImage(post.image!, `moment-${post.id}`)}
                          className="w-full flex items-center justify-center gap-2 py-2 rounded-xl bg-surface-container text-sm font-bold text-primary hover:bg-surface-container-high transition-colors"
                        >
                          <Download className="w-4 h-4" />
                          保存图片到设备
                        </button>
                      ) : (
                        <a
                          href={post.image}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block w-full text-center py-2 text-xs font-bold text-primary hover:underline"
                        >
                          打开原图（可长按保存）
                        </a>
                      )}
                    </div>
                  )}
                  {post.file && (
                    <a
                      href={post.file.url}
                      download={post.file.name}
                      className="flex items-center gap-3 p-3 bg-surface-container rounded-2xl hover:bg-surface-container-high transition-colors"
                    >
                      <div className="p-2 bg-primary/10 rounded-lg">
                        <Briefcase className="w-5 h-5 text-primary" />
                      </div>
                      <div className="flex-grow min-w-0">
                        <p className="text-sm font-bold truncate">{post.file.name}</p>
                        <p className="text-[10px] text-on-surface-variant uppercase font-black">Download File</p>
                      </div>
                    </a>
                  )}
                  {post.audio && (
                    <div className="p-3 bg-surface-container rounded-2xl">
                      <audio src={post.audio} controls className="w-full h-10" />
                    </div>
                  )}
                  <div className="flex items-center gap-6 pt-2 border-t border-surface-container">
                    <button
                      type="button"
                      onClick={() => onLikePost(post.id)}
                      className={cn(
                        'flex items-center gap-2 text-sm font-bold transition-colors',
                        post.likes.includes(viewerProfile?.uid || '') ? 'text-error' : 'text-on-surface-variant hover:text-error'
                      )}
                    >
                      <Heart className={cn('w-5 h-5', post.likes.includes(viewerProfile?.uid || '') && 'fill-current')} />
                      {post.likes.length}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCommentsOpenFor(commentsOpenFor === post.id ? null : post.id)}
                      className={cn(
                        'flex items-center gap-2 text-sm font-bold transition-colors',
                        commentsOpenFor === post.id ? 'text-primary' : 'text-on-surface-variant hover:text-primary'
                      )}
                    >
                      <MessageSquare className="w-5 h-5" />
                      {commentsOpenFor === post.id ? '收起' : '评论'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const snippet = (post.content || '').trim() || '(含图片或附件的动态)';
                        const short = snippet.length > 240 ? `${snippet.slice(0, 240)}…` : snippet;
                        void shareOrCopyLink({
                          title: `${displayName} · Dream Journey Moment`,
                          text: `「${short}」`,
                          url: `${getShareBaseUrl()}#moment=${post.id}`,
                        });
                      }}
                      className="flex items-center gap-2 text-sm font-bold text-on-surface-variant hover:text-primary transition-colors ml-auto"
                    >
                      <Share2 className="w-5 h-5" />
                      分享
                    </button>
                  </div>
                  {commentsOpenFor === post.id && (
                    <MomentCommentsSection postId={post.id} profile={viewerProfile} allUsers={allUsers} onAddComment={onAddComment} />
                  )}
                </div>
              </div>
            );
            })}
          </div>
        )}
      </section>

      <section className="space-y-4">
        <h3 className="text-lg font-bold font-headline text-primary">{friend.name} 的好友</h3>
        {friendUsersOnList.length === 0 ? (
          <p className="text-sm text-on-surface-variant py-2">暂无展示的好友，或列表同步中。</p>
        ) : (
          <div className="flex gap-4 overflow-x-auto pb-4 scrollbar-hide">
            {friendUsersOnList.map((f) => (
              <button
                key={f.uid}
                onClick={() => onSelectFriend(f)}
                className="flex-shrink-0 flex flex-col items-center gap-2 group"
              >
                <img src={f.avatar} alt={f.name} className="w-14 h-14 rounded-full object-cover border-2 border-transparent group-hover:border-primary transition-all" referrerPolicy="no-referrer" />
                <span className="text-[10px] font-bold text-on-surface-variant truncate w-16 text-center">{f.name}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {sentGift && (
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="fixed bottom-24 left-1/2 -translate-x-1/2 bg-tertiary text-on-tertiary px-6 py-3 rounded-full shadow-2xl z-50 flex items-center gap-3 font-bold"
        >
          <Sparkles className="w-5 h-5" />
          Gift Sent! {gifts.find(g => g.id === sentGift)?.icon}
        </motion.div>
      )}

      {showGifts && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-6">
          <motion.div 
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="bg-white rounded-3xl p-8 w-full max-w-sm space-y-6 text-center"
          >
            <div className="w-16 h-16 bg-tertiary/10 rounded-full flex items-center justify-center mx-auto">
              <Gift className="w-8 h-8 text-tertiary" />
            </div>
            <div className="space-y-2">
              <h3 className="text-2xl font-black font-headline">Send a Gift</h3>
              <p className="text-on-surface-variant">Encourage {friend.name} on their journey!</p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              {gifts.map((gift) => (
                <button 
                  key={gift.id}
                  onClick={() => handleSendGift(gift.id)}
                  className="p-4 bg-surface-container-low rounded-2xl hover:bg-tertiary/10 transition-colors group"
                >
                  <span className="text-3xl block mb-2 group-hover:scale-125 transition-transform">{gift.icon}</span>
                  <span className="text-xs font-bold uppercase tracking-widest">{gift.label}</span>
                </button>
              ))}
            </div>
            <button 
              onClick={() => setShowGifts(false)}
              className="w-full py-3 text-on-surface-variant font-bold hover:underline"
            >
              Cancel
            </button>
          </motion.div>
        </div>
      )}

      <div className="flex gap-4">
        <button 
          onClick={() => setShowGifts(true)}
          className="flex-1 py-4 rounded-full bg-tertiary text-on-tertiary font-bold shadow-lg flex items-center justify-center gap-2 active:scale-95 transition-all"
        >
          <Gift className="w-5 h-5" />
          Send Gift
        </button>
        <button 
          type="button"
          onClick={() => onStartChat()}
          className="flex-1 py-4 rounded-full font-bold shadow-lg flex items-center justify-center gap-2 active:scale-95 transition-all bg-primary text-on-primary"
        >
          <MessageSquare className="w-5 h-5" />
          私信
        </button>
      </div>
    </main>
  );
};

const ChatsListView = ({ users, messages, currentUserUid, chatParticipantIds, onSelectChat }: { 
  users: UserProfile[], 
  messages: Message[], 
  currentUserUid: string,
  /** 你关注的人 ∪ 与你有消息往来的人（含对方发给你、你未关注的情况） */
  chatParticipantIds: string[],
  onSelectChat: (friend: UserProfile) => void 
}) => {
  const chatRows = useMemo(() => {
    const latestByUid: Record<string, Message> = {};
    messages.forEach(m => {
      const otherId = m.senderId === currentUserUid ? m.receiverId : m.senderId;
      const cur = latestByUid[otherId];
      if (!cur || new Date(m.timestamp) > new Date(cur.timestamp)) latestByUid[otherId] = m;
    });
    return chatParticipantIds
      .map(uid => ({ uid, msg: latestByUid[uid] }))
      .sort((a, b) => {
        const ta = a.msg ? new Date(a.msg.timestamp).getTime() : 0;
        const tb = b.msg ? new Date(b.msg.timestamp).getTime() : 0;
        return tb - ta;
      });
  }, [messages, currentUserUid, chatParticipantIds]);

  return (
    <div className="p-4 space-y-4 pb-24">
      <h2 className="text-2xl font-bold text-primary mb-2">Chats</h2>
      <p className="text-xs text-on-surface-variant mb-4 px-1 leading-relaxed">
        与你有消息往来的用户会出现在这里；也可在 Friends 里给任意用户发私信，无需互相关注。
      </p>
      {chatParticipantIds.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center space-y-4 px-4">
          <div className="p-6 bg-surface-container rounded-full">
            <UserPlus className="w-12 h-12 text-on-surface-variant opacity-20" />
          </div>
          <p className="text-on-surface-variant font-medium">在 Friends → Discover 点「私信」给任意用户发消息，有往来后会显示在这里。</p>
        </div>
      ) : (
        <div className="space-y-2">
          {chatRows.map(({ uid, msg }) => {
            const friend = users.find(u => u.uid === uid);
            if (!friend) return null;
            return (
              <motion.div
                key={uid}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                onClick={() => onSelectChat(friend)}
                className="flex items-center gap-4 p-4 bg-surface-container-lowest rounded-3xl border border-surface-container hover:bg-surface-container-low transition-colors cursor-pointer"
              >
                <img src={friend.avatar} alt={friend.name} className="w-14 h-14 rounded-full object-cover border-2 border-primary/10" referrerPolicy="no-referrer" />
                <div className="flex-grow min-w-0">
                  <div className="flex justify-between items-center mb-1">
                    <h3 className="font-bold text-lg text-primary truncate">{friend.name}</h3>
                    {msg && (
                      <span className="text-[10px] text-on-surface-variant">{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    )}
                  </div>
                  <p className={cn(
                    "text-sm truncate text-on-surface-variant",
                    msg && msg.receiverId === currentUserUid && !msg.read && "text-primary font-bold"
                  )}>
                    {msg ? msg.content : 'Tap to say hi'}
                  </p>
                </div>
                {msg && msg.receiverId === currentUserUid && !msg.read && (
                  <div className="w-2.5 h-2.5 bg-error rounded-full shrink-0" />
                )}
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
};

const ChatView = ({ friend, messages, onSendMessage, onBack }: { 
  friend: UserProfile, 
  messages: Message[], 
  onSendMessage: (content: string) => void | Promise<void>, 
  onBack: () => void 
}) => {
  const [newMessage, setNewMessage] = useState('');
  const [isSending, setIsSending] = useState(false);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleSend = async () => {
    const text = newMessage.trim();
    if (!text || isSending) return;
    setIsSending(true);
    try {
      await Promise.resolve(onSendMessage(text));
      setNewMessage('');
    } catch {
      /* 错误提示由上层 handleSendMessage 处理 */
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-surface z-[60] flex flex-col">
      <header className="pt-12 pb-4 px-6 bg-white border-b border-surface-container flex items-center gap-4">
        <button onClick={onBack} className="p-2 -ml-2">
          <ChevronRight className="w-6 h-6 rotate-180 text-primary" />
        </button>
        <div className="flex items-center gap-3 flex-grow">
          <img src={friend.avatar} alt={friend.name} className="w-10 h-10 rounded-full object-cover shadow-sm border border-primary/20" referrerPolicy="no-referrer" />
          <div>
            <h3 className="font-bold text-lg leading-tight">{friend.name}</h3>
            <p className="text-[10px] text-on-surface-variant uppercase font-black tracking-widest">Level {friend.level} Navigator</p>
          </div>
        </div>
      </header>

      <div ref={scrollRef} className="flex-grow overflow-y-auto p-6 space-y-4 bg-surface-container-lowest">
        {messages.length > 0 ? messages.map((msg) => {
          const isMe = msg.senderId === auth.currentUser?.uid;
          return (
            <div key={msg.id} className={cn("flex", isMe ? "justify-end" : "justify-start")}>
              <div className={cn(
                "max-w-[80%] p-4 rounded-2xl shadow-sm text-sm font-medium leading-relaxed",
                isMe ? "bg-primary text-on-primary rounded-tr-none" : "bg-white text-on-surface rounded-tl-none border border-surface-container"
              )}>
                {msg.content}
                <div className={cn("text-[8px] mt-1 opacity-60", isMe ? "text-right" : "text-left")}>
                  {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </div>
              </div>
            </div>
          );
        }) : (
          <div className="h-full flex flex-col items-center justify-center text-center space-y-4 opacity-40">
            <MessageSquare className="w-12 h-12" />
            <p className="text-sm font-bold">No messages yet.<br/>Start the conversation!</p>
          </div>
        )}
      </div>

      <div className="p-6 bg-white border-t border-surface-container pb-10">
        <div className="flex gap-3">
          <input 
            type="text"
            value={newMessage}
            onChange={(e) => setNewMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Type a message..."
            disabled={isSending}
            className="flex-grow bg-surface-container-low rounded-full px-6 py-3 border-none focus:ring-2 focus:ring-primary/20 outline-none font-medium disabled:opacity-60"
          />
          <button 
            type="button"
            onClick={handleSend}
            disabled={isSending || !newMessage.trim()}
            className="w-12 h-12 bg-primary text-on-primary rounded-full flex items-center justify-center shadow-lg active:scale-95 transition-all disabled:opacity-50"
          >
            <ArrowRight className="w-6 h-6" />
          </button>
        </div>
      </div>
    </div>
  );
};

const ProfileView = ({ profile, dreams, reflections, onOpenSettings }: { profile: UserProfile | null, dreams: Dream[], reflections: Reflection[], onOpenSettings: (type: string) => void }) => (
  <main className="pt-24 pb-32 px-6 max-w-2xl mx-auto space-y-8">
    <ProfileHeader profile={profile} dreamsCount={dreams.length} onViewBadges={() => onOpenSettings('badges')} />

    <div className="flex flex-col sm:flex-row gap-3 justify-center">
      <button
        type="button"
        onClick={() =>
          void shareOrCopyLink({
            title: `${profile?.name || 'Dream Journey'} · 个人主页`,
            text: `我在用 Dream Journey 追踪 ${dreams.length} 个梦想，连续打卡 ${profile?.streak ?? 0} 天。来一起吧！`,
            url: getShareBaseUrl(),
          })
        }
        className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-primary text-on-primary font-bold text-sm shadow-md hover:opacity-90 active:scale-[0.98] transition-all"
      >
        <Share2 className="w-4 h-4" />
        分享主页 / 复制链接
      </button>
      <button
        type="button"
        onClick={async () => {
          const url = getShareBaseUrl();
          try {
            await navigator.clipboard.writeText(url);
            window.alert('应用链接已复制，可粘贴到微信、QQ。');
          } catch {
            window.prompt('复制链接：', url);
          }
        }}
        className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full border-2 border-primary/30 text-primary font-bold text-sm hover:bg-primary/5 transition-all"
      >
        <Copy className="w-4 h-4" />
        仅复制链接
      </button>
    </div>

    <div className="bg-primary/5 border-2 border-dashed border-primary/20 rounded-3xl p-6 text-center space-y-2">
      <p className="text-[10px] uppercase font-black tracking-[0.2em] text-primary">My Explorer ID</p>
      <p className="text-lg font-mono font-bold text-on-surface select-all cursor-pointer hover:text-primary transition-colors" title="Click to select">
        {profile?.uid.slice(0, 8).toUpperCase()}-{profile?.uid.slice(-4).toUpperCase()}
      </p>
      <p className="text-xs text-on-surface-variant">Share this ID with friends so they can find you!</p>
    </div>

    <div className="bg-surface-container-lowest rounded-3xl overflow-hidden shadow-sm border border-surface-container">
      {[
        { id: 'account', label: 'Account Settings', icon: UserIcon },
        { id: 'notifications', label: 'Notifications', icon: Bell },
        { id: 'privacy', label: 'Privacy & Security', icon: Flag },
      ].map((item, i) => (
        <button 
          key={i} 
          onClick={() => onOpenSettings(item.id)}
          className="w-full flex items-center justify-between p-5 hover:bg-primary/5 transition-all border-b border-surface-container last:border-0 group"
        >
          <div className="flex items-center gap-4">
            <div className="p-2.5 rounded-xl bg-surface-container group-hover:bg-primary/10 transition-colors">
              <item.icon className="w-5 h-5 text-on-surface-variant group-hover:text-primary transition-colors" />
            </div>
            <span className="font-bold text-on-surface group-hover:text-primary transition-colors">{item.label}</span>
          </div>
          <ChevronRight className="w-5 h-5 text-outline group-hover:translate-x-1 transition-transform" />
        </button>
      ))}
      <button 
        onClick={() => signOut(auth)}
        className="w-full flex items-center justify-between p-5 hover:bg-error/5 transition-all text-error group"
      >
        <div className="flex items-center gap-4">
          <div className="p-2.5 rounded-xl bg-error/10">
            <LogOut className="w-5 h-5" />
          </div>
          <span className="font-bold">Sign Out</span>
        </div>
      </button>
    </div>

    <section className="bg-surface-container-lowest rounded-3xl p-6 shadow-sm border border-surface-container space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-bold text-primary">我的 Dream 历史</h3>
        <span className="text-xs text-on-surface-variant">{dreams.length} total</span>
      </div>
      <div className="space-y-3 max-h-72 overflow-auto pr-1">
        {dreams.length === 0 ? (
          <p className="text-sm text-on-surface-variant">还没有 dream，先创建一个开始吧。</p>
        ) : dreams
          .slice()
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
          .map((dream) => (
            <div key={dream.id} className="rounded-2xl bg-surface-container-low p-4 space-y-1">
              <div className="flex items-center justify-between gap-4">
                <p className="font-bold truncate">{dream.title}</p>
                <span className="text-xs text-primary font-bold">{dream.progress}%</span>
              </div>
              <p className="text-xs text-on-surface-variant">
                {dream.habit} · {normalizeTargetDays(dream.targetDays)} days · +{getProgressIncrement(dream)}%/day
              </p>
            </div>
          ))}
      </div>
    </section>

    <section className="bg-surface-container-lowest rounded-3xl p-6 shadow-sm border border-surface-container space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-bold text-primary">每日打卡说的话</h3>
        <span className="text-xs text-on-surface-variant">{reflections.length} logs</span>
      </div>
      <div className="space-y-3 max-h-80 overflow-auto pr-1">
        {reflections.length === 0 ? (
          <p className="text-sm text-on-surface-variant">还没有打卡记录，完成一次 Check-in 后会显示在这里。</p>
        ) : reflections.map((item) => (
          <div key={item.id} className="rounded-2xl bg-surface-container-low p-4 space-y-2">
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm font-bold truncate">{item.dreamTitle || 'Dream check-in'}</p>
              <span className="text-[11px] text-on-surface-variant whitespace-nowrap">
                {new Date(item.createdAt).toLocaleDateString()}
              </span>
            </div>
            <p className="text-sm text-on-surface whitespace-pre-wrap break-words">{getReflectionContent(item) || '（未填写）'}</p>
          </div>
        ))}
      </div>
    </section>
  </main>
);

const SettingsDetailView = ({ type, profile, onBack, onUpdateProfile }: { type: string, profile: UserProfile | null, onBack: () => void, onUpdateProfile: (data: Partial<UserProfile>) => void }) => {
  const titles: Record<string, string> = {
    account: 'Account Settings',
    notifications: 'Notifications',
    privacy: 'Privacy & Security'
  };

  const [name, setName] = useState(profile?.name || '');
  const [avatar, setAvatar] = useState(profile?.avatar || '');
  const [virtualAvatar, setVirtualAvatar] = useState(profile?.virtualAvatar || 'explorer');
  const [searchable, setSearchable] = useState(profile?.settings?.searchable ?? true);
  const [showFriends, setShowFriends] = useState(profile?.settings?.showFriends ?? true);
  const [visibility, setVisibility] = useState(profile?.settings?.visibility || 'public');
  const [telegramChatId, setTelegramChatId] = useState(profile?.telegramChatId || '');
  const [emailMessageNotifications, setEmailMessageNotifications] = useState(profile?.settings?.emailMessageNotifications ?? true);

  const virtualAvatars = [
    { id: 'explorer', label: 'Explorer', icon: '🏃' },
    { id: 'hiker', label: 'Hiker', icon: '🥾' },
    { id: 'cyclist', label: 'Cyclist', icon: '🚴' },
    { id: 'pilot', label: 'Pilot', icon: '👨‍✈️' },
  ];

  const handleSave = () => {
    if (type === 'account') {
      onUpdateProfile({ name, avatar, virtualAvatar });
    } else if (type === 'privacy') {
      onUpdateProfile({ 
        settings: { 
          ...profile?.settings, 
          searchable, 
          showFriends,
          visibility: visibility as any 
        } 
      });
    } else if (type === 'notifications') {
      onUpdateProfile({
        telegramChatId: telegramChatId.trim(),
        settings: {
          ...profile?.settings,
          emailMessageNotifications,
        }
      });
    }
    onBack();
  };

  return (
    <main className="pt-24 pb-32 px-6 max-w-2xl mx-auto space-y-8">
      <button onClick={onBack} className="flex items-center gap-2 text-primary font-bold mb-4 hover:translate-x-[-4px] transition-transform">
        <ChevronRight className="w-5 h-5 rotate-180" />
        Back to Profile
      </button>

      <header className="space-y-2">
        <h2 className="text-3xl font-extrabold text-on-surface font-headline tracking-tight">{titles[type]}</h2>
        <p className="text-on-surface-variant font-medium">Manage your {titles[type].toLowerCase()} and preferences.</p>
      </header>

      {type === 'account' && (
        <div className="space-y-8">
          <div className="bg-surface-container-lowest p-6 rounded-3xl border border-surface-container space-y-6">
            <div className="space-y-4">
              <label className="block text-sm font-black uppercase tracking-widest text-on-surface-variant">Profile Name</label>
              <input 
                type="text" 
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-4 py-3 bg-surface-container-low rounded-xl border-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <div className="space-y-4">
              <label className="block text-sm font-black uppercase tracking-widest text-on-surface-variant">Profile Avatar</label>
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 rounded-full overflow-hidden border-2 border-primary">
                  <img src={avatar} alt="Preview" className="w-full h-full object-cover" />
                </div>
                <div className="flex-grow space-y-2">
                  <label className="flex items-center gap-2 px-4 py-2 bg-primary/10 text-primary rounded-xl cursor-pointer hover:bg-primary/20 transition-colors font-bold text-sm w-fit">
                    <Camera className="w-4 h-4" />
                    Upload Image
                    <input 
                      type="file" 
                      className="hidden" 
                      accept="image/*" 
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          const reader = new FileReader();
                          reader.onloadend = () => setAvatar(reader.result as string);
                          reader.readAsDataURL(file);
                        }
                      }} 
                    />
                  </label>
                  <input 
                    type="text" 
                    value={avatar}
                    onChange={(e) => setAvatar(e.target.value)}
                    placeholder="Or paste image URL..."
                    className="w-full px-4 py-2 bg-surface-container-low rounded-xl border-none text-xs focus:ring-2 focus:ring-primary/20"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="bg-surface-container-lowest p-6 rounded-3xl border border-surface-container space-y-6">
            <label className="block text-sm font-black uppercase tracking-widest text-on-surface-variant">Virtual Avatar (Walking Character)</label>
            <div className="grid grid-cols-4 gap-4">
              {virtualAvatars.map((av) => (
                <button 
                  key={av.id}
                  onClick={() => setVirtualAvatar(av.id)}
                  className={cn(
                    "p-4 rounded-2xl flex flex-col items-center gap-2 transition-all",
                    virtualAvatar === av.id ? "bg-primary text-on-primary shadow-lg scale-105" : "bg-surface-container-low hover:bg-primary/10"
                  )}
                >
                  <span className="text-2xl">{av.icon}</span>
                  <span className="text-[10px] font-bold uppercase tracking-widest">{av.label}</span>
                </button>
              ))}
            </div>
          </div>

          <button 
            onClick={handleSave}
            className="w-full py-4 bg-primary text-on-primary rounded-full font-bold shadow-xl hover:bg-primary-dim transition-all"
          >
            Save Changes
          </button>
        </div>
      )}

      {type === 'notifications' && (
        <div className="space-y-8">
          <div className="bg-surface-container-lowest p-6 rounded-3xl border border-surface-container space-y-4">
            <h3 className="text-sm font-black uppercase tracking-widest text-on-surface-variant">Email Alerts</h3>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Receive an email when someone sends you a private message.
            </p>
            <button
              type="button"
              onClick={() => setEmailMessageNotifications((v) => !v)}
              className="w-full flex items-center justify-between p-3 rounded-2xl bg-surface-container-low"
            >
              <span className="text-sm font-bold">Message email notifications</span>
              <span className={cn("px-3 py-1 rounded-full text-xs font-bold", emailMessageNotifications ? "bg-primary text-on-primary" : "bg-surface-container-highest text-on-surface-variant")}>
                {emailMessageNotifications ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>

          <div className="bg-surface-container-lowest p-6 rounded-3xl border border-surface-container space-y-4">
            <h3 className="text-sm font-black uppercase tracking-widest text-on-surface-variant">Telegram Bot Alerts</h3>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Bind your Telegram Chat ID to receive new chat message notifications outside the app.
            </p>
            <input
              type="text"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
              placeholder="e.g. 123456789 or -100xxxxxxxxxx"
              className="w-full px-4 py-3 bg-surface-container-low rounded-xl border-none focus:ring-2 focus:ring-primary/20"
            />
            <p className="text-[11px] text-on-surface-variant">
              Tip: message your bot first, then use a bot like @userinfobot to get your chat ID.
            </p>
          </div>

          <div className="bg-surface-container-lowest p-6 rounded-3xl border border-surface-container space-y-6">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-black uppercase tracking-widest text-on-surface-variant">Recent Visitors</h3>
              <span className="bg-primary/10 text-primary text-xs font-bold px-3 py-1 rounded-full">
                {profile?.visitors?.length || 0} Total
              </span>
            </div>
            <div className="space-y-4">
              {profile?.visitors && profile.visitors.length > 0 ? profile.visitors.map((v, i) => (
                <div key={i} className="flex items-center gap-4 p-3 bg-surface-container-low rounded-2xl">
                  <img src={v.avatar} alt={v.name} className="w-10 h-10 rounded-full object-cover" referrerPolicy="no-referrer" />
                  <div className="flex-grow">
                    <p className="font-bold text-sm">{v.name}</p>
                    <p className="text-[10px] text-on-surface-variant">{new Date(v.timestamp).toLocaleString()}</p>
                  </div>
                </div>
              )) : (
                <p className="text-center py-4 text-on-surface-variant text-sm">No recent visitors.</p>
              )}
            </div>
          </div>

          <div className="bg-surface-container-lowest p-6 rounded-3xl border border-surface-container space-y-6">
            <h3 className="text-sm font-black uppercase tracking-widest text-on-surface-variant">Activity Feed</h3>
            <div className="space-y-4">
              {profile?.notifications && profile.notifications.length > 0 ? profile.notifications.map((n, i) => (
                <div key={n.id || i} className={cn("p-4 rounded-2xl flex items-start gap-4", n.read ? "bg-surface-container-low opacity-60" : "bg-primary/5 border border-primary/20")}>
                  <div className="p-2 bg-white rounded-lg shadow-sm">
                    {n.type === 'gift' && <Gift className="w-4 h-4 text-tertiary" />}
                    {n.type === 'visit' && <Users className="w-4 h-4 text-primary" />}
                    {n.type === 'follow' && <UserPlus className="w-4 h-4 text-secondary" />}
                    {n.type === 'completion' && <Trophy className="w-4 h-4 text-secondary" />}
                  </div>
                  <div className="flex-grow">
                    <p className="text-sm font-bold">
                      {n.type === 'gift' && `${n.fromName} sent you a ${n.giftType}!`}
                      {n.type === 'visit' && `${n.fromName} visited your profile.`}
                      {n.type === 'follow' && `${n.fromName} started following you.`}
                      {n.type === 'completion' && `You completed your dream: ${n.dreamTitle}!`}
                    </p>
                    <p className="text-[10px] text-on-surface-variant">{new Date(n.timestamp).toLocaleString()}</p>
                  </div>
                </div>
              )) : (
                <p className="text-center py-4 text-on-surface-variant text-sm">No notifications yet.</p>
              )}
            </div>
          </div>

          <button 
            onClick={handleSave}
            className="w-full py-4 bg-primary text-on-primary rounded-full font-bold shadow-xl hover:bg-primary-dim transition-all"
          >
            Save Notification Settings
          </button>
        </div>
      )}

      {type === 'privacy' && (
        <div className="space-y-8">
          <div className="bg-surface-container-lowest p-6 rounded-3xl border border-surface-container space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold">Searchable Profile</h3>
                <p className="text-xs text-on-surface-variant">Allow others to find you by name or email.</p>
              </div>
              <button 
                onClick={() => setSearchable(!searchable)}
                className={cn(
                  "w-12 h-6 rounded-full transition-colors relative",
                  searchable ? "bg-primary" : "bg-surface-container-highest"
                )}
              >
                <div className={cn(
                  "absolute top-1 w-4 h-4 bg-white rounded-full transition-all",
                  searchable ? "left-7" : "left-1"
                )} />
              </button>
            </div>

            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold">Show Friend List</h3>
                <p className="text-xs text-on-surface-variant">Allow others to see your friends list.</p>
              </div>
              <button 
                onClick={() => setShowFriends(!showFriends)}
                className={cn(
                  "w-12 h-6 rounded-full transition-colors relative",
                  showFriends ? "bg-primary" : "bg-surface-container-highest"
                )}
              >
                <div className={cn(
                  "absolute top-1 w-4 h-4 bg-white rounded-full transition-all",
                  showFriends ? "left-7" : "left-1"
                )} />
              </button>
            </div>

            <div className="space-y-4 pt-4 border-t border-surface-container">
              <h3 className="font-bold">Profile Visibility</h3>
              <div className="grid grid-cols-3 gap-3">
                {['public', 'friends', 'private'].map((v) => (
                  <button 
                    key={v}
                    onClick={() => setVisibility(v)}
                    className={cn(
                      "py-3 rounded-xl text-xs font-bold uppercase tracking-widest transition-all",
                      visibility === v ? "bg-primary text-on-primary shadow-md" : "bg-surface-container-low hover:bg-primary/10"
                    )}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button 
            onClick={handleSave}
            className="w-full py-4 bg-primary text-on-primary rounded-full font-bold shadow-xl hover:bg-primary-dim transition-all"
          >
            Save Privacy Settings
          </button>
        </div>
      )}
    </main>
  );
};

// --- Views ---

const BottomNav = ({ activeView, setView, notificationCount = 0, unreadMessageCount = 0 }: { 
  activeView: View, 
  setView: (v: View) => void, 
  notificationCount?: number,
  unreadMessageCount?: number
}) => {
  const tabs = [
    { id: 'dashboard', label: 'Journey', icon: LayoutDashboard },
    { id: 'feed', label: 'Moments', icon: Compass },
    { id: 'chats', label: 'Chats', icon: MessageSquare },
    { id: 'friends', label: 'Friends', icon: Users },
    { id: 'profile', label: 'Profile', icon: UserIcon },
  ];

  return (
    <nav className="fixed bottom-0 left-0 w-full z-50 flex justify-around items-center px-4 pb-8 pt-4 bg-white/80 backdrop-blur-2xl shadow-[0_-8px_32px_rgba(0,0,0,0.06)] rounded-t-[2.5rem]">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          onClick={() => setView(tab.id as View)}
          className={cn(
            "flex flex-col items-center justify-center px-5 py-2 transition-all duration-300 rounded-full relative",
            activeView === tab.id 
              ? "bg-primary/10 text-primary" 
              : "text-on-surface-variant hover:text-primary"
          )}
        >
          <div className="relative">
            <tab.icon className={cn("w-6 h-6 mb-1", activeView === tab.id && "fill-current")} />
            {tab.id === 'profile' && notificationCount > 0 && (
              <div className="absolute -top-1 -right-1 w-3 h-3 bg-error rounded-full border-2 border-white flex items-center justify-center">
                <span className="text-[6px] text-white font-bold">{notificationCount > 9 ? '9+' : notificationCount}</span>
              </div>
            )}
            {tab.id === 'chats' && unreadMessageCount > 0 && (
              <div className="absolute -top-1 -right-1 w-3 h-3 bg-error rounded-full border-2 border-white flex items-center justify-center">
                <span className="text-[6px] text-white font-bold">{unreadMessageCount > 9 ? '9+' : unreadMessageCount}</span>
              </div>
            )}
          </div>
          <span className="font-headline text-[11px] font-semibold tracking-wide">{tab.label}</span>
        </button>
      ))}
    </nav>
  );
};

// --- Views ---

function mapAuthError(error: unknown, fallback: string): string {
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: string }).code) : '';
  const map: Record<string, string> = {
    'auth/popup-blocked': '请允许本站弹出窗口后重试。',
    'auth/cancelled-popup-request': '已取消登录。',
    'auth/unauthorized-domain': `当前域名未授权，请在 Firebase 控制台 Authentication → 设置 → 已授权网域 中添加：${typeof window !== 'undefined' ? window.location.hostname : ''}`,
    'auth/operation-not-allowed': '该登录方式未在 Firebase 控制台启用（Authentication → 登录方式）。',
    'auth/popup-closed-by-user': '登录窗口已关闭。',
    'auth/invalid-email': '邮箱格式不正确。',
    'auth/user-disabled': '该账号已被停用。',
    'auth/user-not-found': '没有该邮箱对应的账号，请先注册。',
    'auth/wrong-password': '密码错误。',
    'auth/invalid-credential': '邮箱或密码不正确。',
    'auth/email-already-in-use': '该邮箱已注册，请直接登录。',
    'auth/weak-password': '密码至少 6 位，请换一个更强的密码。',
    'auth/too-many-requests': '尝试次数过多，请稍后再试。',
  };
  return map[code] || fallback;
}

const LandingView = ({ onStart }: { onStart: () => void }) => {
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [authPanel, setAuthPanel] = useState<'google' | 'email'>('google');
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [lang, setLang] = useState<'zh' | 'en'>('zh');
  const [checkedToday, setCheckedToday] = useState(false);
  const [todayNote, setTodayNote] = useState('');
  const [draftGoal, setDraftGoal] = useState('');
  const [goals, setGoals] = useState<string[]>(['每天运动 30 分钟', '阅读 15 分钟']);
  const previewProgress = checkedToday ? 42 : 36;

  const t = lang === 'zh'
    ? {
        heroTitle: '把日常习惯，走成你的全球旅程',
        heroDesc: '打卡、设目标、看进度。每天前进一步，梦想就近一点。',
        checkin: '每日打卡',
        checkinBtn: checkedToday ? '今天已打卡' : '完成今日打卡',
        note: '一句话记录',
        notePlaceholder: '今天为梦想做了什么？',
        progress: '旅程进度',
        progressHint: '示例预览（登录后同步真实数据）',
        goals: '本周目标',
        addGoal: '添加目标',
        addGoalPlaceholder: '输入一个小目标',
        start: '快速体验',
      }
    : {
        heroTitle: 'Turn daily habits into a global journey',
        heroDesc: 'Check in, set goals, and track progress. Small steps move big dreams.',
        checkin: 'Daily Check-in',
        checkinBtn: checkedToday ? 'Checked in today' : 'Complete check-in',
        note: 'One-line reflection',
        notePlaceholder: 'What did you do for your dream today?',
        progress: 'Journey Progress',
        progressHint: 'Preview only (syncs after sign-in)',
        goals: 'Weekly Goals',
        addGoal: 'Add goal',
        addGoalPlaceholder: 'Type a small goal',
        start: 'Try now',
      };

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setLoginError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error: unknown) {
      console.error('Login failed:', error);
      setLoginError(mapAuthError(error, '登录失败，请重试。'));
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleEmailAuth = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setLoginError('请填写邮箱和密码。');
      return;
    }
    if (emailMode === 'signup') {
      if (password.length < 6) {
        setLoginError('密码至少需要 6 个字符。');
        return;
      }
      if (password !== confirmPassword) {
        setLoginError('两次输入的密码不一致。');
        return;
      }
    }
    setIsLoggingIn(true);
    setLoginError(null);
    try {
      if (emailMode === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        const name = displayName.trim() || trimmedEmail.split('@')[0] || 'Explorer';
        await updateProfile(cred.user, { displayName: name });
      } else {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      }
    } catch (error: unknown) {
      console.error('Email auth failed:', error);
      setLoginError(mapAuthError(error, '邮箱登录失败，请重试。'));
    } finally {
      setIsLoggingIn(false);
    }
  };

  return (
    <div className="relative min-h-screen px-6 py-10 md:py-16 max-w-6xl mx-auto overflow-hidden">
      <div className="fixed inset-0 bg-gradient-to-b from-primary/5 via-background to-secondary/5 pointer-events-none" />
      <div className="fixed inset-0 pattern-bg opacity-30 pointer-events-none" />
      <div className="absolute top-20 left-[-10%] w-72 h-72 bg-primary-container/20 blob-bg rounded-full" />
      <div className="absolute bottom-40 right-[-10%] w-96 h-96 bg-secondary-container/20 blob-bg rounded-full" />

      <header className="relative z-10 w-full flex items-center justify-between mb-6">
        <h1 className="font-headline font-black text-primary text-2xl uppercase tracking-widest">Dream Journey</h1>
        <div className="flex items-center gap-2 p-1 rounded-full bg-surface-container-low">
          <button type="button" className={cn('px-3 py-1.5 rounded-full text-xs font-bold', lang === 'zh' ? 'bg-primary text-on-primary' : 'text-on-surface-variant')} onClick={() => setLang('zh')}>中文</button>
          <button type="button" className={cn('px-3 py-1.5 rounded-full text-xs font-bold', lang === 'en' ? 'bg-primary text-on-primary' : 'text-on-surface-variant')} onClick={() => setLang('en')}>EN</button>
        </div>
      </header>

      <main className="relative z-10 grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-surface-container-lowest/90 rounded-3xl p-6 md:p-8 shadow-sm border border-surface-container space-y-6">
          <div className="space-y-3">
            <h2 className="font-headline text-3xl md:text-5xl font-bold text-on-surface tracking-tight leading-tight">
              {t.heroTitle}
            </h2>
            <p className="text-on-surface-variant text-base md:text-lg">{t.heroDesc}</p>
          </div>
          <div className="relative overflow-hidden rounded-2xl border border-surface-container bg-gradient-to-tr from-primary/10 to-secondary/10 p-3">
            <img
              src="https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=1200&q=80"
              alt="Journey illustration"
              className="w-full h-64 md:h-72 object-cover rounded-xl"
              referrerPolicy="no-referrer"
            />
            <div className="absolute top-5 left-5 bg-white/90 px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1">
              <Leaf className="w-4 h-4 text-primary" /> {t.checkin}
            </div>
          </div>
          <button
            type="button"
            onClick={onStart}
            className="w-full md:w-auto px-6 py-3 rounded-full bg-primary text-on-primary font-bold inline-flex items-center justify-center gap-2 hover:opacity-90 transition-all"
          >
            <Flag className="w-4 h-4" />
            {t.start}
            <ChevronRight className="w-4 h-4" />
          </button>
        </section>

        <section className="space-y-4">
          <div className="bg-surface-container-lowest rounded-3xl p-5 border border-surface-container shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-primary flex items-center gap-2"><Zap className="w-4 h-4" />{t.checkin}</h3>
              <button
                type="button"
                onClick={() => setCheckedToday((v) => !v)}
                className={cn('px-4 py-2 rounded-full text-xs font-bold transition-all', checkedToday ? 'bg-secondary-container text-on-secondary-container' : 'bg-primary text-on-primary')}
              >
                {t.checkinBtn}
              </button>
            </div>
            <label className="block text-xs font-bold uppercase tracking-wider text-on-surface-variant">{t.note}</label>
            <textarea
              value={todayNote}
              onChange={(e) => setTodayNote(e.target.value)}
              placeholder={t.notePlaceholder}
              className="w-full p-3 rounded-xl bg-surface-container-low border-none focus:ring-2 focus:ring-primary/20 min-h-[90px]"
            />
          </div>

          <div className="bg-surface-container-lowest rounded-3xl p-5 border border-surface-container shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-primary flex items-center gap-2"><Footprints className="w-4 h-4" />{t.progress}</h3>
              <span className="text-xs text-on-surface-variant">{t.progressHint}</span>
            </div>
            <div className="h-3 bg-surface-container-high rounded-full overflow-hidden">
              <div className="h-full bg-primary transition-all duration-500" style={{ width: `${previewProgress}%` }} />
            </div>
            <div className="text-xs text-on-surface-variant">{previewProgress}% complete</div>
          </div>

          <div className="bg-surface-container-lowest rounded-3xl p-5 border border-surface-container shadow-sm space-y-3">
            <h3 className="font-bold text-primary flex items-center gap-2"><Sparkles className="w-4 h-4" />{t.goals}</h3>
            <div className="space-y-2">
              {goals.map((g, idx) => (
                <div key={`${g}-${idx}`} className="px-3 py-2 rounded-xl bg-surface-container-low text-sm flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-primary" />
                  <span>{g}</span>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                value={draftGoal}
                onChange={(e) => setDraftGoal(e.target.value)}
                placeholder={t.addGoalPlaceholder}
                className="flex-1 px-3 py-2 rounded-xl bg-surface-container-low border-none focus:ring-2 focus:ring-primary/20"
              />
              <button
                type="button"
                onClick={() => {
                  const val = draftGoal.trim();
                  if (!val) return;
                  setGoals((prev) => [...prev, val].slice(-6));
                  setDraftGoal('');
                }}
                className="px-3 py-2 rounded-xl bg-primary text-on-primary font-bold inline-flex items-center gap-1"
              >
                <PlusCircle className="w-4 h-4" />
                {t.addGoal}
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 w-full flex flex-col items-center gap-6 mt-10 max-w-md mx-auto px-2">
        {loginError && (
          <div className="bg-error-container text-error px-6 py-3 rounded-xl text-sm font-bold w-full text-center">
            {loginError}
          </div>
        )}

        <div className="flex w-full p-1 bg-surface-container-low rounded-full">
          <button
            type="button"
            onClick={() => { setAuthPanel('google'); setLoginError(null); }}
            className={cn(
              'flex-1 py-2.5 rounded-full text-sm font-bold transition-all',
              authPanel === 'google' ? 'bg-primary text-on-primary shadow' : 'text-on-surface-variant'
            )}
          >
            Google
          </button>
          <button
            type="button"
            onClick={() => { setAuthPanel('email'); setLoginError(null); }}
            className={cn(
              'flex-1 py-2.5 rounded-full text-sm font-bold transition-all flex items-center justify-center gap-1',
              authPanel === 'email' ? 'bg-primary text-on-primary shadow' : 'text-on-surface-variant'
            )}
          >
            <Mail className="w-4 h-4" />
            邮箱
          </button>
        </div>

        {authPanel === 'google' ? (
          <>
            <div className="flex gap-3">
              <div className="w-12 h-2 bg-primary rounded-full" />
              <div className="w-3 h-2 bg-surface-container-highest rounded-full" />
              <div className="w-3 h-2 bg-surface-container-highest rounded-full" />
            </div>
            <button
              type="button"
              onClick={handleLogin}
              disabled={isLoggingIn}
              className="group relative bg-primary text-on-primary font-headline font-bold text-lg px-12 py-5 rounded-full shadow-2xl transition-all duration-300 hover:bg-primary-dim hover:scale-105 active:scale-95 flex items-center gap-3 overflow-hidden disabled:opacity-70 disabled:scale-100 w-full justify-center"
            >
              <div className="absolute inset-0 bg-gradient-to-t from-black/10 to-transparent pointer-events-none" />
              {isLoggingIn ? (
                <div className="w-6 h-6 border-2 border-on-primary border-t-transparent rounded-full animate-spin" />
              ) : (
                <LogIn className="w-6 h-6" />
              )}
              {isLoggingIn ? '连接中…' : '使用 Google 登录'}
              {!isLoggingIn && <ArrowRight className="w-6 h-6 transition-transform duration-300 group-hover:translate-x-2" />}
            </button>
          </>
        ) : (
          <div className="w-full space-y-4">
            <div className="flex gap-2 text-sm font-bold">
              <button
                type="button"
                onClick={() => { setEmailMode('signin'); setLoginError(null); }}
                className={cn('flex-1 py-2 rounded-xl border-2 transition-all', emailMode === 'signin' ? 'border-primary bg-primary/5 text-primary' : 'border-transparent bg-surface-container-low text-on-surface-variant')}
              >
                登录
              </button>
              <button
                type="button"
                onClick={() => { setEmailMode('signup'); setLoginError(null); }}
                className={cn('flex-1 py-2 rounded-xl border-2 transition-all', emailMode === 'signup' ? 'border-primary bg-primary/5 text-primary' : 'border-transparent bg-surface-container-low text-on-surface-variant')}
              >
                注册账号
              </button>
            </div>
            {emailMode === 'signup' && (
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="昵称（可选）"
                autoComplete="nickname"
                className="w-full px-4 py-3 rounded-xl bg-surface-container-low border-none focus:ring-2 focus:ring-primary/30 outline-none"
              />
            )}
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="邮箱"
              autoComplete="email"
              className="w-full px-4 py-3 rounded-xl bg-surface-container-low border-none focus:ring-2 focus:ring-primary/30 outline-none"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="密码（至少 6 位）"
              autoComplete={emailMode === 'signup' ? 'new-password' : 'current-password'}
              className="w-full px-4 py-3 rounded-xl bg-surface-container-low border-none focus:ring-2 focus:ring-primary/30 outline-none"
            />
            {emailMode === 'signup' && (
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="确认密码"
                autoComplete="new-password"
                className="w-full px-4 py-3 rounded-xl bg-surface-container-low border-none focus:ring-2 focus:ring-primary/30 outline-none"
              />
            )}
            <button
              type="button"
              onClick={() => void handleEmailAuth()}
              disabled={isLoggingIn}
              className="w-full py-4 rounded-full bg-primary text-on-primary font-headline font-bold shadow-lg hover:bg-primary-dim transition-all disabled:opacity-70 flex items-center justify-center gap-2"
            >
              {isLoggingIn ? (
                <div className="w-6 h-6 border-2 border-on-primary border-t-transparent rounded-full animate-spin" />
              ) : (
                <Mail className="w-5 h-5" />
              )}
              {emailMode === 'signup' ? '注册并登录' : '邮箱登录'}
            </button>
          </div>
        )}
      </footer>
    </div>
  );
};

const CreateView = ({ onLaunch, onCancel }: { onLaunch: (title: string, habit: string, targetDays: number, dailyProgressIncrement: number, dailyStepGoal: number) => void, onCancel?: () => void }) => {
  const [title, setTitle] = useState('');
  const [habit, setHabit] = useState('');
  const [targetDays, setTargetDays] = useState<number>(DEFAULT_TARGET_DAYS);
  const [dailyProgressIncrement, setDailyProgressIncrement] = useState<number>(normalizeDailyProgressIncrement(undefined, DEFAULT_TARGET_DAYS));
  const [dailyStepGoal, setDailyStepGoal] = useState<number>(getDailyStepTarget(DEFAULT_TARGET_DAYS));
  const estimatedDailySteps = normalizeDailyStepGoal(dailyStepGoal, targetDays);

  useEffect(() => {
    const normalizedDays = normalizeTargetDays(targetDays);
    setDailyProgressIncrement(normalizeDailyProgressIncrement(undefined, normalizedDays));
    setDailyStepGoal(getDailyStepTarget(normalizedDays));
  }, [targetDays]);

  return (
    <main className="min-h-screen flex flex-col items-center justify-start pt-12 pb-24 px-6 md:px-12 max-w-4xl mx-auto">
      {onCancel && (
        <div className="w-full max-w-4xl mb-4">
          <button type="button" onClick={onCancel} className="text-sm font-bold text-primary flex items-center gap-2 hover:opacity-80">
            <ChevronRight className="w-5 h-5 rotate-180" />
            Back to Journey
          </button>
        </div>
      )}
      <header className="w-full mb-12 flex flex-col items-center">
        <h1 className="text-3xl font-extrabold text-primary mb-8 tracking-tight font-headline">Create Your Dream</h1>
        <div className="relative w-full max-md flex justify-between items-center px-2">
          <div className="absolute top-1/2 left-0 w-full h-1.5 bg-surface-container-high -translate-y-1/2 rounded-full z-0">
            <div className="h-full w-2/3 bg-primary-container rounded-full" />
          </div>
          <div className="z-10 flex flex-col items-center gap-2">
            <div className="w-10 h-10 rounded-full bg-primary text-on-primary flex items-center justify-center font-bold text-sm shadow-lg">1</div>
            <span className="text-[10px] font-bold text-primary uppercase tracking-widest">Destination</span>
          </div>
          <div className="z-10 flex flex-col items-center gap-2">
            <div className="w-10 h-10 rounded-full bg-primary text-on-primary flex items-center justify-center font-bold text-sm shadow-lg ring-4 ring-primary/20">2</div>
            <span className="text-[10px] font-bold text-primary uppercase tracking-widest">Vehicle</span>
          </div>
          <div className="z-10 flex flex-col items-center gap-2">
            <div className="w-10 h-10 rounded-full bg-surface-container-highest text-on-surface-variant flex items-center justify-center font-bold text-sm">3</div>
            <span className="text-[10px] font-bold text-on-surface-variant uppercase tracking-widest">Pace</span>
          </div>
        </div>
      </header>

      <section className="w-full space-y-8">
        <div className="group relative bg-surface-container-lowest p-8 rounded-lg transition-all duration-300 hover:shadow-xl">
          <div className="flex items-start gap-6">
            <div className="flex-shrink-0 w-16 h-16 rounded-xl bg-primary-container/20 flex items-center justify-center">
              <Compass className="text-primary w-8 h-8" />
            </div>
            <div className="flex-grow">
              <label className="block text-xl font-bold text-on-surface mb-2 font-headline">Where are you headed? (Your Dream)</label>
              <p className="text-on-surface-variant text-sm mb-4 leading-relaxed">Visualize your ultimate destination. Whether it's a physical place or a mountain of personal growth.</p>
              <div className="relative">
                <input 
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-6 py-4 bg-surface-container-low border-none rounded-lg text-lg focus:ring-2 focus:ring-primary-container transition-all placeholder:text-on-surface-variant/40" 
                  placeholder="e.g., Go to Iceland" 
                  type="text"
                />
                <Briefcase className="absolute right-4 top-1/2 -translate-y-1/2 text-primary/40 w-5 h-5" />
              </div>
            </div>
          </div>
          <div className="absolute -right-2 -top-2 w-12 h-12 bg-tertiary-container rounded-full flex items-center justify-center rotate-12 opacity-80 shadow-sm">
            <MapIcon className="text-on-tertiary-container w-6 h-6" />
          </div>
        </div>

        <div className="group relative bg-surface-container-lowest p-8 rounded-lg transition-all duration-300 hover:shadow-xl">
          <div className="flex items-start gap-6">
            <div className="flex-shrink-0 w-16 h-16 rounded-xl bg-secondary-container/20 flex items-center justify-center">
              <Zap className="text-secondary w-8 h-8 fill-current" />
            </div>
            <div className="flex-grow">
              <label className="block text-xl font-bold text-on-surface mb-2 font-headline">What will take you there? (Your Habit)</label>
              <p className="text-on-surface-variant text-sm mb-4 leading-relaxed">The vehicle that carries you. What small action will you repeat every single day?</p>
              <div className="relative">
                <input 
                  value={habit}
                  onChange={(e) => setHabit(e.target.value)}
                  className="w-full px-6 py-4 bg-surface-container-low border-none rounded-lg text-lg focus:ring-2 focus:ring-secondary-container transition-all placeholder:text-on-surface-variant/40" 
                  placeholder="e.g., Study Python" 
                  type="text"
                />
                <Zap className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary/40 w-5 h-5" />
              </div>
            </div>
          </div>
        </div>

        <div className="group relative bg-surface-container-lowest p-8 rounded-lg transition-all duration-300 hover:shadow-xl overflow-hidden">
          <div className="flex items-start gap-6">
            <div className="flex-shrink-0 w-16 h-16 rounded-xl bg-tertiary-container/20 flex items-center justify-center">
              <Mountain className="text-tertiary w-8 h-8" />
            </div>
            <div className="flex-grow">
              <h3 className="text-xl font-bold text-on-surface mb-2 font-headline">Set your pace by completion days</h3>
              <p className="text-on-surface-variant text-sm mb-6 leading-relaxed">The fewer days you set, the faster daily progress increases.</p>
              <div className="mt-6 space-y-3">
                <label className="block text-sm font-bold text-on-surface-variant uppercase tracking-wide">
                  Target Days
                </label>
                <input
                  type="number"
                  min={1}
                  value={targetDays}
                  onChange={(e) => setTargetDays(normalizeTargetDays(Number(e.target.value)))}
                  className="w-full px-5 py-3 bg-surface-container-low border-none rounded-lg text-base focus:ring-2 focus:ring-tertiary-container transition-all"
                />
                <label className="block text-sm font-bold text-on-surface-variant uppercase tracking-wide pt-2">
                  Daily Progress per Check-in (%)
                </label>
                <input
                  type="number"
                  min={0.5}
                  max={100}
                  step={0.5}
                  value={dailyProgressIncrement}
                  onChange={(e) => setDailyProgressIncrement(normalizeDailyProgressIncrement(Number(e.target.value), targetDays))}
                  className="w-full px-5 py-3 bg-surface-container-low border-none rounded-lg text-base focus:ring-2 focus:ring-tertiary-container transition-all"
                />
                <label className="block text-sm font-bold text-on-surface-variant uppercase tracking-wide pt-2">
                  Daily Step Goal
                </label>
                <input
                  type="number"
                  min={1000}
                  max={50000}
                  step={100}
                  value={dailyStepGoal}
                  onChange={(e) => setDailyStepGoal(normalizeDailyStepGoal(Number(e.target.value), targetDays))}
                  className="w-full px-5 py-3 bg-surface-container-low border-none rounded-lg text-base focus:ring-2 focus:ring-tertiary-container transition-all"
                />
                <p className="text-sm text-on-surface-variant">
                  Daily check-in progress: <span className="font-bold text-primary">+{dailyProgressIncrement}%</span> · Step goal: <span className="font-bold text-primary">{estimatedDailySteps.toLocaleString()}</span>/day
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <footer className="w-full mt-16 text-center space-y-8">
        <button
          onClick={() => onLaunch(
            title,
            habit,
            normalizeTargetDays(targetDays),
            normalizeDailyProgressIncrement(dailyProgressIncrement, targetDays),
            normalizeDailyStepGoal(dailyStepGoal, targetDays)
          )}
          disabled={!title || !habit || targetDays < 1 || dailyProgressIncrement <= 0}
          className="relative z-10 px-12 py-5 bg-primary text-on-primary font-bold text-xl rounded-full shadow-xl hover:scale-105 active:scale-95 transition-all flex items-center gap-3 mx-auto disabled:opacity-50 disabled:scale-100"
        >
          Launch My Journey
          <Zap className="w-6 h-6 fill-current" />
        </button>
        <p className="text-on-surface-variant/60 text-xs font-medium tracking-wide">
          DREAM JOURNEY © 2024 · BE BRAVE
        </p>
      </footer>
    </main>
  );
};

const MomentCommentsSection = ({ postId, profile, allUsers, onAddComment }: {
  postId: string,
  profile: UserProfile | null,
  allUsers: UserProfile[],
  onAddComment: (postId: string, text: string) => void | Promise<void>
}) => {
  const [comments, setComments] = useState<PostComment[]>([]);
  const [text, setText] = useState('');
  const [isPosting, setIsPosting] = useState(false);
  const userById = useMemo(() => {
    const map = new Map<string, UserProfile>();
    allUsers.forEach((u) => map.set(u.uid, u));
    return map;
  }, [allUsers]);

  useEffect(() => {
    const q = query(collection(db, 'posts', postId, 'comments'), orderBy('timestamp', 'asc'));
    const unsub = onSnapshot(q, (snap) => {
      setComments(snap.docs.map(d => ({ id: d.id, ...d.data() } as PostComment)));
    }, (e) => console.error('Comments listener:', e));
    return () => unsub();
  }, [postId]);

  const submit = async () => {
    const trimmed = text.trim();
    if (!profile || !trimmed || isPosting) return;
    setIsPosting(true);
    try {
      await Promise.resolve(onAddComment(postId, trimmed));
      setText('');
    } catch {
      /* alert 由 handleAddComment 处理 */
    } finally {
      setIsPosting(false);
    }
  };

  return (
    <div className="mt-3 pt-3 border-t border-surface-container space-y-3">
      <div className="space-y-2 max-h-48 overflow-y-auto">
        {comments.length === 0 ? (
          <p className="text-xs text-on-surface-variant">No comments yet.</p>
        ) : (
          comments.map((c) => {
            const latestAuthor = userById.get(c.uid);
            const displayName = latestAuthor?.name || c.userName;
            return (
            <div key={c.id} className="text-xs bg-surface-container-low/80 rounded-xl p-2">
              <div className="flex items-center gap-2">
                <span className="font-bold text-primary">{displayName}</span>
                <span className="text-[10px] text-on-surface-variant">{new Date(c.timestamp).toLocaleString()}</span>
              </div>
              <p className="mt-1 leading-relaxed">{c.content}</p>
            </div>
          );
          })
        )}
      </div>
      <div className="flex gap-2 items-center">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={profile ? '写评论…' : '登录后评论'}
          disabled={!profile || isPosting}
          className="flex-grow min-w-0 px-3 py-2 rounded-full bg-surface-container-low text-sm border-none focus:ring-2 focus:ring-primary/20 disabled:opacity-60"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && text.trim() && profile) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <button
          type="button"
          disabled={!profile || !text.trim() || isPosting}
          onClick={() => void submit()}
          className="p-2.5 rounded-full bg-primary text-on-primary disabled:opacity-40 shrink-0"
          aria-label="Send comment"
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

const FeedView = ({ profile, posts, allUsers, onAddPost, onLikePost, onDeletePost, onAddComment }: {
  profile: UserProfile | null, 
  posts: Post[],
  allUsers: UserProfile[],
  onAddPost: (content: string, image?: string, file?: { name: string, url: string }, audio?: string) => void, 
  onLikePost: (postId: string) => void,
  onDeletePost: (postId: string) => void,
  onAddComment: (postId: string, text: string) => void | Promise<void>
}) => {
  const [isCreating, setIsCreating] = useState(false);
  const [content, setContent] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [file, setFile] = useState<{ name: string, url: string } | null>(null);
  const [audio, setAudio] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [commentsOpenFor, setCommentsOpenFor] = useState<string | null>(null);
  const userById = useMemo(() => {
    const map = new Map<string, UserProfile>();
    allUsers.forEach((u) => map.set(u.uid, u));
    return map;
  }, [allUsers]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, type: 'image' | 'file' | 'audio') => {
    const selectedFile = e.target.files?.[0];
    e.target.value = '';
    if (!selectedFile) return;
    setMediaError(null);
    const reader = new FileReader();
    reader.onerror = () => setMediaError('Could not read file.');
    reader.onloadend = () => {
      const result = reader.result as string;
      if (type === 'image') {
        void (async () => {
          try {
            let out = await compressImageDataUrl(result);
            if (out.length > MAX_FIRESTORE_FIELD_CHARS) {
              out = await compressImageDataUrl(result, 960, 0.72);
            }
            if (out.length > MAX_FIRESTORE_FIELD_CHARS) {
              out = await compressImageDataUrl(result, 720, 0.65);
            }
            if (out.length > MAX_FIRESTORE_FIELD_CHARS) {
              setMediaError('Photo is too large even after compression. Try a smaller image.');
              return;
            }
            setImage(out);
          } catch {
            setMediaError('Could not process image.');
          }
        })();
      } else if (type === 'audio') {
        if (result.length > MAX_FIRESTORE_FIELD_CHARS) {
          setMediaError('Audio clip is too large for storage. Try a shorter recording.');
          return;
        }
        setAudio(result);
      } else {
        if (result.length > MAX_FIRESTORE_FIELD_CHARS) {
          setMediaError('File is too large to attach.');
          return;
        }
        setFile({ name: selectedFile.name, url: result });
      }
    };
    reader.readAsDataURL(selectedFile);
  };

  return (
    <main className="pt-24 pb-32 px-6 max-w-2xl mx-auto space-y-8">
      <header className="flex justify-between items-center gap-3">
        <h2 className="text-3xl font-black text-primary font-headline shrink-0">Moments</h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            title="分享 Moments"
            onClick={() =>
              void shareOrCopyLink({
                title: 'Dream Journey · Moments',
                text: `${profile?.name || '我'} 的动态广场 — Dream Journey`,
                url: `${getShareBaseUrl()}#moments`,
              })
            }
            className="bg-surface-container-high text-primary p-3 rounded-full shadow-md hover:bg-surface-container-highest transition-transform hover:scale-105"
          >
            <Share2 className="w-6 h-6" />
          </button>
          <button
            type="button"
            onClick={() => setIsCreating(true)}
            className="bg-primary text-on-primary p-3 rounded-full shadow-lg hover:scale-110 transition-transform"
          >
            <PlusCircle className="w-6 h-6" />
          </button>
        </div>
      </header>

      <AnimatePresence>
        {isCreating && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            className="bg-surface-container-lowest p-6 rounded-3xl shadow-xl border border-surface-container space-y-4"
          >
            <div className="flex justify-between items-center">
              <h3 className="font-bold font-headline">Share your progress</h3>
              <button onClick={() => setIsCreating(false)}><X className="w-5 h-5" /></button>
            </div>
            <textarea 
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="What's on your mind?"
              className="w-full p-4 bg-surface-container-low rounded-2xl border-none focus:ring-2 focus:ring-primary/20 min-h-[120px]"
            />
            <div className="space-y-2">
              {image && (
                <div className="relative w-full aspect-video rounded-2xl overflow-hidden">
                  <img src={image} alt="Upload" className="w-full h-full object-cover" />
                  <button onClick={() => setImage(null)} className="absolute top-2 right-2 bg-black/50 text-white p-1 rounded-full"><X className="w-4 h-4" /></button>
                </div>
              )}
              {file && (
                <div className="flex items-center justify-between p-3 bg-surface-container rounded-xl">
                  <div className="flex items-center gap-2">
                    <Briefcase className="w-5 h-5 text-primary" />
                    <span className="text-sm font-medium truncate max-w-[200px]">{file.name}</span>
                  </div>
                  <button onClick={() => setFile(null)}><X className="w-4 h-4" /></button>
                </div>
              )}
              {audio && (
                <div className="flex items-center justify-between p-3 bg-surface-container rounded-xl">
                  <audio src={audio} controls className="h-8 flex-grow mr-2" />
                  <button onClick={() => setAudio(null)}><X className="w-4 h-4" /></button>
                </div>
              )}
            </div>

            {mediaError && (
              <p className="text-xs font-bold text-error bg-error-container/30 px-3 py-2 rounded-xl">{mediaError}</p>
            )}
            <div className="flex flex-wrap gap-4 items-center justify-between">
              <div className="flex gap-4">
                <label className="flex items-center gap-2 text-primary font-bold cursor-pointer hover:opacity-80 transition-opacity">
                  <ImageIcon className="w-5 h-5" />
                  <input type="file" className="hidden" accept="image/*" onChange={(e) => handleFileUpload(e, 'image')} />
                </label>
                <label className="flex items-center gap-2 text-primary font-bold cursor-pointer hover:opacity-80 transition-opacity">
                  <Briefcase className="w-5 h-5" />
                  <input type="file" className="hidden" onChange={(e) => handleFileUpload(e, 'file')} />
                </label>
                <label className="flex items-center gap-2 text-primary font-bold cursor-pointer hover:opacity-80 transition-opacity">
                  <Zap className="w-5 h-5" />
                  <input type="file" className="hidden" accept="audio/*" onChange={(e) => handleFileUpload(e, 'audio')} />
                </label>
              </div>
              <button 
                type="button"
                onClick={() => {
                  onAddPost(content, image || undefined, file || undefined, audio || undefined);
                  setContent('');
                  setImage(null);
                  setFile(null);
                  setAudio(null);
                  setMediaError(null);
                  setIsCreating(false);
                }}
                disabled={!content.trim() && !image && !file && !audio}
                className="px-8 py-2 bg-primary text-on-primary rounded-full font-bold disabled:opacity-50"
              >
                Post
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="space-y-6">
        {posts.length === 0 ? (
          <div className="text-center py-20 space-y-4">
            <div className="w-20 h-20 bg-surface-container rounded-full flex items-center justify-center mx-auto text-on-surface-variant">
              <MessageSquare className="w-10 h-10 opacity-20" />
            </div>
            <p className="text-on-surface-variant font-medium">No moments yet. Share your journey!</p>
          </div>
        ) : (
          posts.map((post) => {
          const latestAuthor = userById.get(post.uid);
          const displayName = latestAuthor?.name || post.userName;
          const displayAvatar = latestAuthor?.avatar || post.userAvatar;
          return (
          <div key={post.id} className="bg-surface-container-lowest rounded-3xl shadow-sm border border-surface-container overflow-hidden">
            <div className="p-4 flex items-center gap-3">
              <img src={displayAvatar} alt={displayName} className="w-10 h-10 rounded-full object-cover" referrerPolicy="no-referrer" />
              <div className="flex-grow min-w-0">
                <p className="font-bold text-sm">{displayName}</p>
                <p className="text-[10px] text-on-surface-variant">{new Date(post.timestamp).toLocaleString()}</p>
              </div>
              {profile && post.uid === profile.uid && (
                <button
                  type="button"
                  onClick={() => { if (confirm('Delete this moment?')) onDeletePost(post.id); }}
                  className="p-2 rounded-full text-error hover:bg-error-container/30 transition-colors shrink-0"
                  title="Delete"
                  aria-label="Delete moment"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="px-4 pb-4 space-y-4">
              <p className="text-sm leading-relaxed">{post.content}</p>
              {post.image && (
                <div className="rounded-2xl overflow-hidden border border-surface-container space-y-2">
                  <img src={post.image} alt="Post" className="w-full h-auto" referrerPolicy="no-referrer" />
                  {post.image.startsWith('data:') ? (
                    <button
                      type="button"
                      onClick={() => saveMomentImage(post.image!, `moment-${post.id}`)}
                      className="w-full flex items-center justify-center gap-2 py-2 rounded-xl bg-surface-container text-sm font-bold text-primary hover:bg-surface-container-high transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      保存图片到设备
                    </button>
                  ) : (
                    <a
                      href={post.image}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block w-full text-center py-2 text-xs font-bold text-primary hover:underline"
                    >
                      打开原图（可长按保存）
                    </a>
                  )}
                </div>
              )}
              {post.file && (
                <a 
                  href={post.file.url} 
                  download={post.file.name}
                  className="flex items-center gap-3 p-3 bg-surface-container rounded-2xl hover:bg-surface-container-high transition-colors"
                >
                  <div className="p-2 bg-primary/10 rounded-lg">
                    <Briefcase className="w-5 h-5 text-primary" />
                  </div>
                  <div className="flex-grow min-w-0">
                    <p className="text-sm font-bold truncate">{post.file.name}</p>
                    <p className="text-[10px] text-on-surface-variant uppercase font-black">Download File</p>
                  </div>
                </a>
              )}
              {post.audio && (
                <div className="p-3 bg-surface-container rounded-2xl">
                  <audio src={post.audio} controls className="w-full h-10" />
                </div>
              )}
              <div className="flex items-center gap-6 pt-2 border-t border-surface-container">
                <button 
                  type="button"
                  onClick={() => onLikePost(post.id)}
                  className={cn("flex items-center gap-2 text-sm font-bold transition-colors", post.likes.includes(profile?.uid || '') ? "text-error" : "text-on-surface-variant hover:text-error")}
                >
                  <Heart className={cn("w-5 h-5", post.likes.includes(profile?.uid || '') && "fill-current")} />
                  {post.likes.length}
                </button>
                <button 
                  type="button"
                  onClick={() => setCommentsOpenFor(commentsOpenFor === post.id ? null : post.id)}
                  className={cn(
                    "flex items-center gap-2 text-sm font-bold transition-colors",
                    commentsOpenFor === post.id ? "text-primary" : "text-on-surface-variant hover:text-primary"
                  )}
                >
                  <MessageSquare className="w-5 h-5" />
                  {commentsOpenFor === post.id ? 'Hide' : 'Comments'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const snippet = (post.content || '').trim() || '(含图片或附件的动态)';
                    const short = snippet.length > 240 ? `${snippet.slice(0, 240)}…` : snippet;
                    void shareOrCopyLink({
                      title: `${displayName} · Dream Journey Moment`,
                      text: `「${short}」`,
                      url: `${getShareBaseUrl()}#moment=${post.id}`,
                    });
                  }}
                  className="flex items-center gap-2 text-sm font-bold text-on-surface-variant hover:text-primary transition-colors ml-auto"
                >
                  <Share2 className="w-5 h-5" />
                  分享
                </button>
              </div>
              {commentsOpenFor === post.id && (
                <MomentCommentsSection postId={post.id} profile={profile} allUsers={allUsers} onAddComment={onAddComment} />
              )}
            </div>
          </div>
          );
          })
        )}
      </div>
    </main>
  );
};

const BadgesDetailView = ({ profile, onBack }: { profile: UserProfile | null, onBack: () => void }) => {
  const habits = profile?.habits || 0;
  const streak = profile?.streak || 0;
  
  // Logic: 5 tasks = 1 badge. If streak > 100, 5 tasks = 1.2 badges.
  const multiplier = streak >= 100 ? 1.2 : 1;
  const earnedBadges = Math.floor((habits / 5) * multiplier);

  const badgeLevels = [
    { id: 1, title: 'Novice Dreamer', req: 1, icon: Leaf, color: 'text-green-500' },
    { id: 2, title: 'Steady Walker', req: 5, icon: Footprints, color: 'text-blue-500' },
    { id: 3, title: 'Mountain Climber', req: 10, icon: Mountain, color: 'text-amber-500' },
    { id: 4, title: 'Star Gazer', req: 20, icon: Sparkles, color: 'text-purple-500' },
    { id: 5, title: 'Dream Master', req: 50, icon: Trophy, color: 'text-primary' },
    { id: 6, title: 'Legendary Explorer', req: 100, icon: Zap, color: 'text-error' },
  ];

  return (
    <main className="pt-24 pb-32 px-6 max-w-2xl mx-auto space-y-8">
      <div className="flex items-center gap-4 mb-8">
        <button onClick={onBack} className="p-2 hover:bg-surface-container rounded-full transition-colors">
          <ChevronRight className="w-6 h-6 rotate-180" />
        </button>
        <h2 className="text-2xl font-black font-headline">My Badges</h2>
      </div>

      <div className="bg-primary/5 p-8 rounded-3xl border border-primary/20 space-y-4">
        <div className="flex justify-between items-center">
          <h3 className="font-bold font-headline text-primary">Progress Stats</h3>
          {streak >= 100 && (
            <span className="bg-error text-white text-[10px] font-black px-3 py-1 rounded-full animate-pulse uppercase tracking-widest">
              1.2x Acceleration Active!
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="bg-white p-4 rounded-2xl shadow-sm">
            <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">Total Tasks</p>
            <p className="text-2xl font-black text-primary">{habits}</p>
          </div>
          <div className="bg-white p-4 rounded-2xl shadow-sm">
            <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">Badge Score</p>
            <p className="text-2xl font-black text-primary">{earnedBadges}</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-6">
        {badgeLevels.map((badge) => {
          const isUnlocked = earnedBadges >= badge.req;
          return (
            <div key={badge.id} className={cn(
              "p-6 rounded-3xl border-2 flex flex-col items-center text-center gap-4 transition-all",
              isUnlocked ? "bg-surface-container-lowest border-primary shadow-lg scale-105" : "bg-surface-container-low border-transparent opacity-40 grayscale"
            )}>
              <div className={cn("w-16 h-16 rounded-2xl flex items-center justify-center", isUnlocked ? "bg-primary/10" : "bg-surface-container-high")}>
                <badge.icon className={cn("w-10 h-10", isUnlocked ? badge.color : "text-on-surface-variant")} />
              </div>
              <div>
                <h4 className="font-black font-headline text-sm">{badge.title}</h4>
                <p className="text-[10px] font-bold text-on-surface-variant uppercase tracking-widest">Requires {badge.req} Badges</p>
              </div>
              {isUnlocked && (
                <div className="bg-primary text-on-primary text-[8px] font-black px-2 py-0.5 rounded-full uppercase tracking-widest">
                  Unlocked
                </div>
              )}
            </div>
          );
        })}
      </div>
    </main>
  );
};

const DashboardView = ({ profile, dreams, reflections, friendUids, friendsDreams, allUsers, onCheckIn, activeDreamId, onSelectActiveDream, onAddDream }: { profile: UserProfile | null, dreams: Dream[], reflections: Reflection[], friendUids: string[], friendsDreams: Dream[], allUsers: UserProfile[], onCheckIn: (dreamId: string, reflection: string) => void, activeDreamId: string | null, onSelectActiveDream: (dreamId: string) => void, onAddDream: () => void }) => {
  const activeDream =
    dreams.find((d) => d.id === activeDreamId) ||
    dreams.find((d) => d.id === profile?.showcasedDreamId) ||
    dreams[0];
  const [habitSelected, setHabitSelected] = useState(false);
  const [reflection, setReflection] = useState('');
  const [isCheckingIn, setIsCheckingIn] = useState(false);

  const canCheckIn = habitSelected && reflection.trim().length > 0;
  const quickReflection = 'Quick check-in from dashboard';

  const friendCompareRows = useMemo(() => {
    return friendUids.slice(0, 30).map((uid) => {
      const u = allUsers.find((x) => x.uid === uid);
      const dream = pickFriendDreamForCompare(uid, friendsDreams, activeDream, u?.showcasedDreamId);
      return {
        uid,
        name: u?.name ?? '好友',
        avatar: u?.avatar,
        dream,
        progress: dream?.progress ?? 0,
        dreamTitle: dream?.title ?? '暂无梦想数据',
      };
    });
  }, [friendUids, friendsDreams, activeDream, allUsers]);

  const virtualAvatars: Record<string, string> = {
    explorer: '🏃',
    hiker: '🥾',
    cyclist: '🚴',
    pilot: '👨‍✈️',
  };

  const today = new Date().toISOString().split('T')[0];
  const lastCheckInDate = activeDream?.lastCheckIn?.split('T')[0];
  const alreadyCheckedIn = lastCheckInDate === today;

  return (
    <div className="bg-background min-h-screen pb-32">
      <header className="fixed top-0 w-full flex justify-between items-center px-4 py-4 bg-white/70 backdrop-blur-xl z-50 gap-2">
        <div className="w-10 h-10 rounded-full bg-primary-container overflow-hidden shrink-0">
          <img src={profile?.avatar || "https://picsum.photos/seed/avatar/100/100"} alt="Avatar" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
        </div>
        <h1 className="text-lg sm:text-xl font-black text-primary uppercase tracking-widest font-headline truncate text-center flex-1 min-w-0">Dream Journey</h1>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            title="分享旅途"
            onClick={() =>
              void shareOrCopyLink({
                title: '我的 Dream Journey 旅途',
                text:
                  `${profile?.name || '我'} · ${dreams.length} 个梦想 · 连续 ${profile?.streak ?? 0} 天\n` +
                  (activeDream
                    ? `当前：${activeDream.title}（${activeDream.progress}%）每日习惯：${activeDream.habit}`
                    : ''),
                url: `${getShareBaseUrl()}#journey`,
              })
            }
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-primary/10 transition-colors text-primary"
          >
            <Share2 className="w-5 h-5" />
          </button>
          <button type="button" className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-primary/10 transition-colors text-primary">
            <Bell className="w-6 h-6" />
          </button>
        </div>
      </header>

      <main className="pt-24 px-6 max-w-2xl mx-auto space-y-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">
            {dreams.length} dream{dreams.length !== 1 ? 's' : ''} · tap map to switch
          </p>
          <button
            type="button"
            onClick={onAddDream}
            className="flex items-center gap-2 px-4 py-2 rounded-full bg-primary text-on-primary text-sm font-bold shadow-md hover:opacity-90 active:scale-95 transition-all"
          >
            <PlusCircle className="w-4 h-4" />
            Add dream
          </button>
        </div>

        {dreams.length > 0 && (
          <section className="rounded-xl border border-surface-container bg-surface-container-lowest/80 p-4 shadow-sm space-y-2">
            <label htmlFor="compare-dream-select" className="text-xs font-black uppercase tracking-widest text-primary">
              选择用于和好友对比的 Dream
            </label>
            <select
              id="compare-dream-select"
              value={activeDream?.id || ''}
              onChange={(e) => onSelectActiveDream(e.target.value)}
              className="w-full rounded-xl bg-surface-container-low border border-surface-container px-3 py-2 text-sm font-medium outline-none focus:ring-2 focus:ring-primary/30"
            >
              {dreams.map((dream) => (
                <option key={dream.id} value={dream.id}>
                  {dream.title} ({dream.progress}%)
                </option>
              ))}
            </select>
            <p className="text-[11px] text-on-surface-variant">
              切换后会立刻更新与好友的进度对比，并保存为你主页默认展示的 dream。
            </p>
          </section>
        )}

        {profile?.notifications && profile.notifications.some(n => !n.read) && (
          <div className="flex items-center gap-3 p-4 bg-tertiary-container rounded-lg shadow-lg animate-pulse">
            <Gift className="w-6 h-6 text-on-tertiary-container fill-current" />
            <p className="text-sm font-semibold text-on-tertiary-container">You have new notifications!</p>
          </div>
        )}

        {friendCompareRows.length > 0 && (
          <section className="space-y-3 rounded-xl border border-surface-container bg-surface-container-lowest/80 p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-black uppercase tracking-widest text-primary">进度对比</h3>
              <p className="text-[10px] text-on-surface-variant text-right leading-tight max-w-[14rem]">
                与当前选中梦想同名则比同一条；否则比好友进度最高的梦想
              </p>
            </div>
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <img src={profile?.avatar || 'https://picsum.photos/seed/me/80/80'} alt="" className="w-9 h-9 rounded-full object-cover shrink-0 ring-2 ring-primary" referrerPolicy="no-referrer" />
                <div className="flex-grow min-w-0 space-y-1">
                  <div className="flex justify-between text-xs font-bold gap-2">
                    <span className="truncate">我 · {activeDream?.title ?? '—'}</span>
                    <span className="text-primary shrink-0">{activeDream?.progress ?? 0}%</span>
                  </div>
                  <div className="h-2.5 w-full bg-surface-container-high rounded-full overflow-hidden">
                    <div className="h-full bg-primary rounded-full transition-all duration-500" style={{ width: `${activeDream?.progress ?? 0}%` }} />
                  </div>
                </div>
              </div>
              {friendCompareRows.map((row, i) => {
                const hue = ['bg-tertiary', 'bg-secondary', 'bg-error/80', 'bg-amber-500'][i % 4];
                return (
                  <div key={row.uid} className="flex items-center gap-3">
                    <img src={row.avatar || `https://picsum.photos/seed/${row.uid}/80/80`} alt="" className="w-9 h-9 rounded-full object-cover shrink-0 ring-2 ring-surface-container-high" referrerPolicy="no-referrer" />
                    <div className="flex-grow min-w-0 space-y-1">
                      <div className="flex justify-between text-xs font-bold gap-2">
                        <span className="truncate">{row.name} · {row.dreamTitle}</span>
                        <span className="text-on-surface-variant shrink-0">{row.progress}%</span>
                      </div>
                      <div className="h-2.5 w-full bg-surface-container-high rounded-full overflow-hidden">
                        <div className={cn('h-full rounded-full transition-all duration-500', hue)} style={{ width: `${row.progress}%` }} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section className="grid grid-cols-2 gap-4">
          <div className="bg-surface-container-lowest p-6 rounded-lg flex flex-col justify-between h-40 shadow-sm">
            <Footprints className="text-primary w-8 h-8" />
            <div>
              <p className="text-on-surface-variant text-xs font-medium uppercase tracking-wider">Distance</p>
              <p className="text-2xl font-bold font-headline text-primary">
                {activeDream ? `${getDreamDistance(activeDream)}km` : "0km"} 
                <span className="text-sm font-medium text-on-surface-variant"> to {activeDream?.title || "Destination"}</span>
              </p>
            </div>
          </div>
          <div className="bg-surface-container-lowest p-6 rounded-lg flex flex-col justify-between h-40 shadow-sm">
            <Flame className="text-error w-8 h-8 fill-current" />
            <div>
              <p className="text-on-surface-variant text-xs font-medium uppercase tracking-wider">Momentum</p>
              <p className="text-2xl font-bold font-headline text-error">{profile?.streak || 0}-day Streak</p>
            </div>
          </div>
        </section>

        <section className="relative bg-surface-container-low rounded-xl h-[500px] overflow-hidden shadow-inner border border-surface-container">
          <p className="absolute top-2 left-3 right-3 z-40 text-[10px] text-on-surface-variant font-medium leading-snug pointer-events-none">
            大图标：你的各条梦想 · 小头像：好友在同一路线上的位置（与上方面条对比规则一致）
          </p>
          <div className="absolute inset-0 opacity-20 pointer-events-none pattern-bg" />
          <svg className="absolute inset-0 w-full h-full" viewBox="0 0 400 500" fill="none">
            <path d="M200 450C200 450 50 350 100 250C150 150 300 200 300 100C300 50 200 50 200 50" stroke="var(--color-primary)" strokeDasharray="12 12" strokeLinecap="round" strokeWidth="8" className="opacity-20" />
          </svg>
          
          <div className="absolute top-8 left-1/2 -translate-x-1/2 flex flex-col items-center">
            <div className="w-12 h-12 bg-primary rounded-full flex items-center justify-center text-on-primary shadow-xl ring-4 ring-white">
              <Flag className="w-6 h-6 fill-current" />
            </div>
          </div>

          {friendCompareRows.map((row, fi) => {
            const progress = row.progress;
            const spread = (fi - (friendCompareRows.length - 1) / 2) * 28;
            const baseLeft = 200 + Math.sin(progress / 10) * 50 + spread;
            return (
              <motion.div
                key={`friend-${row.uid}`}
                initial={false}
                animate={{
                  top: `${450 - (400 * progress / 100)}px`,
                  left: `${baseLeft}px`,
                }}
                className="absolute flex flex-col items-center z-[15] pointer-events-none -translate-x-1/2"
              >
                <div className="relative">
                  <div className="w-9 h-9 rounded-full overflow-hidden shadow-md ring-2 ring-tertiary border border-white">
                    <img src={row.avatar || `https://picsum.photos/seed/${row.uid}/80/80`} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                  </div>
                  <span className="absolute -bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap text-[8px] font-black text-on-surface-variant bg-white/90 px-1 rounded">
                    {row.progress}%
                  </span>
                </div>
              </motion.div>
            );
          })}

          {/* Render all dreams on the map */}
          {dreams.map((dream, idx) => {
            const isActive = dream.id === activeDreamId;
            const progress = dream.progress || 0;
            // Offset multiple characters slightly so they don't overlap perfectly
            const xOffset = (idx - (dreams.length - 1) / 2) * 20;
            
            return (
              <motion.div 
                key={dream.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectActiveDream(dream.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectActiveDream(dream.id); } }}
                initial={false}
                animate={{ 
                  top: `${450 - (400 * progress / 100)}px`,
                  left: `${200 + (Math.sin(progress / 10) * 50) + xOffset}px` 
                }}
                className={cn(
                  "absolute flex flex-col items-center z-20 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-2xl",
                  isActive ? "z-30" : "opacity-60 grayscale-[0.5] hover:opacity-90"
                )}
              >
                <div className="relative">
                  {isActive && <div className="absolute -inset-4 bg-primary/20 rounded-full animate-ping" />}
                  <div className={cn(
                    "w-12 h-12 rounded-xl bg-white flex items-center justify-center shadow-lg relative z-10 border-2",
                    isActive ? "border-primary w-16 h-16" : "border-surface-container"
                  )}>
                    <span className={isActive ? "text-4xl" : "text-2xl"}>
                      {virtualAvatars[profile?.virtualAvatar || 'explorer']}
                    </span>
                  </div>
                </div>
                {isActive && (
                  <div className="mt-2 bg-primary text-on-primary px-2 py-0.5 rounded-full shadow-md whitespace-nowrap">
                    <p className="text-[8px] font-black uppercase tracking-tighter">{dream.title}</p>
                  </div>
                )}
              </motion.div>
            );
          })}
        </section>

        <section className="space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-[0.2em] text-on-surface-variant px-2">Today's Quest: {activeDream?.habit}</h2>
          <div 
            onClick={() => setHabitSelected(!habitSelected)}
            className={cn(
              "p-8 rounded-3xl shadow-sm flex items-center justify-between group transition-all cursor-pointer border-2",
              habitSelected 
                ? "bg-primary/5 border-primary shadow-lg scale-[1.02]" 
                : "bg-surface-container-lowest border-transparent hover:border-primary/20"
            )}
          >
            <div className="flex items-center gap-6">
              <div className={cn(
                "w-16 h-16 rounded-2xl flex items-center justify-center transition-transform",
                habitSelected ? "bg-primary text-on-primary rotate-0" : "bg-secondary-container text-secondary rotate-3 group-hover:rotate-0"
              )}>
                <Zap className="w-8 h-8 fill-current" />
              </div>
              <div>
                <h3 className="text-xl font-bold font-headline text-on-surface">Daily Habit</h3>
                <p className="text-on-surface-variant font-medium">{activeDream?.habit || "Complete your daily action"}</p>
              </div>
            </div>
            <div className={cn(
              "w-10 h-10 rounded-full border-2 flex items-center justify-center transition-colors",
              habitSelected ? "bg-primary border-primary text-on-primary" : "border-outline text-outline group-hover:border-primary group-hover:text-primary"
            )}>
              {habitSelected ? <Sparkles className="w-6 h-6 fill-current" /> : <ChevronRight className="w-6 h-6" />}
            </div>
          </div>

          {habitSelected && !alreadyCheckedIn && (
            <motion.div 
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              className="space-y-4 pt-4"
            >
              <label className="block text-sm font-bold uppercase tracking-widest text-on-surface-variant px-2">How do you feel today?</label>
              <textarea 
                value={reflection}
                onChange={(e) => setReflection(e.target.value)}
                placeholder="Write at least one sentence about your progress..."
                className="w-full p-6 bg-surface-container-low rounded-3xl border-none focus:ring-2 focus:ring-primary/20 min-h-[120px] text-lg"
              />
            </motion.div>
          )}
        </section>

        <section className="space-y-3 rounded-xl border border-surface-container bg-surface-container-lowest/80 p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-black uppercase tracking-widest text-primary">最近打卡说的话</h3>
            <span className="text-[10px] text-on-surface-variant">{reflections.length} 条</span>
          </div>
          {reflections.length === 0 ? (
            <p className="text-sm text-on-surface-variant">今天打卡后，你说的话会显示在这里。</p>
          ) : (
            <div className="space-y-2 max-h-56 overflow-auto pr-1">
              {reflections.map((item) => (
                <div key={item.id} className="rounded-xl bg-surface-container-low p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold truncate">{item.dreamTitle || 'Dream check-in'}</p>
                    <span className="text-[10px] text-on-surface-variant whitespace-nowrap">
                      {new Date(item.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="text-sm text-on-surface break-words whitespace-pre-wrap">{getReflectionContent(item) || '（未填写）'}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            onClick={() => {
              if (activeDream) {
                setIsCheckingIn(true);
                onCheckIn(activeDream.id, quickReflection);
              }
            }}
            disabled={alreadyCheckedIn || isCheckingIn || !activeDream}
            className={cn(
              "w-full py-4 rounded-full text-base font-bold font-headline shadow-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:scale-100",
              alreadyCheckedIn
                ? "bg-surface-container-highest text-on-surface-variant"
                : "bg-secondary text-on-secondary hover:opacity-90 active:scale-95"
            )}
          >
            {isCheckingIn ? (
              <div className="w-5 h-5 border-2 border-on-secondary border-t-transparent rounded-full animate-spin" />
            ) : (
              <Zap className="w-5 h-5" />
            )}
            {alreadyCheckedIn ? "Today done" : "Quick Check-in"}
          </button>
          <button 
            onClick={() => {
              if (activeDream) {
                setIsCheckingIn(true);
                onCheckIn(activeDream.id, reflection);
              }
            }}
            disabled={!canCheckIn || alreadyCheckedIn || isCheckingIn || !activeDream}
            className={cn(
              "w-full py-4 rounded-full text-base font-bold font-headline shadow-xl transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:scale-100",
              alreadyCheckedIn 
                ? "bg-surface-container-highest text-on-surface-variant" 
                : "bg-primary text-on-primary hover:bg-primary-dim active:scale-95"
            )}
          >
            {isCheckingIn ? (
              <div className="w-5 h-5 border-2 border-on-primary border-t-transparent rounded-full animate-spin" />
            ) : (
              <Footprints className="w-5 h-5" />
            )}
            {alreadyCheckedIn ? "Already Checked-in Today" : "Check-in & Walk"}
          </button>
        </div>
      </main>
    </div>
  );
};

const SuccessView = ({ profile, dreams, onBack }: { profile: UserProfile | null, dreams: Dream[], onBack: () => void }) => {
  const activeDream = dreams[0];
  const progress = activeDream?.progress || 0;
  const walkedSteps = activeDream
    ? getDreamDailyStepTarget(activeDream)
    : getDailyStepTarget(DEFAULT_TARGET_DAYS);

  return (
    <main className="relative min-h-screen overflow-hidden flex flex-col items-center justify-center terrain-mesh px-6">
      <div className="absolute inset-0 pointer-events-none">
        <Sparkles className="absolute text-tertiary-container/30 w-12 h-12 top-[10%] left-[15%] rotate-12" />
        <Leaf className="absolute text-secondary-container/40 w-16 h-16 top-[20%] right-[10%] -rotate-12" />
        <Trophy className="absolute text-tertiary-container/40 w-20 h-20 bottom-[15%] right-[12%]" />
      </div>

      <div className="relative z-10 w-full max-w-2xl text-center space-y-12">
        <header className="space-y-4">
          <div className="inline-flex items-center justify-center w-20 h-20 bg-tertiary-container rounded-full achievement-glow mb-6">
            <Zap className="text-on-tertiary-container w-10 h-10 fill-current" />
          </div>
          <h1 className="font-headline text-4xl md:text-6xl font-extrabold tracking-tight text-on-surface leading-[1.1]">
            Great work!<br/>
            <span className="text-primary">You walked {walkedSteps.toLocaleString()} steps toward {activeDream?.title || 'your dream'}!</span>
          </h1>
        </header>

        <div className="relative py-12">
          <div className="h-4 w-full bg-surface-container-high rounded-full overflow-hidden mb-8">
            <div className="h-full bg-gradient-to-r from-secondary to-secondary-container transition-all duration-1000" style={{ width: `${progress}%` }} />
          </div>
          <div className="absolute top-0 -translate-x-1/2 flex flex-col items-center transition-all duration-1000" style={{ left: `${progress}%` }}>
            <div className="w-16 h-16 rounded-full border-4 border-white shadow-xl bg-primary overflow-hidden">
              <img src={profile?.avatar || "https://picsum.photos/seed/avatar/100/100"} alt="Avatar" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
            </div>
            <div className="mt-2 bg-white px-3 py-1 rounded-full shadow-sm">
              <span className="text-xs font-bold text-primary tracking-widest uppercase">{progress}% Complete</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-6">
          <div className="bg-white/50 backdrop-blur-sm p-6 rounded-3xl border border-white/20 shadow-sm">
            <p className="text-[10px] uppercase font-black tracking-widest text-on-surface-variant mb-1">Current Streak</p>
            <p className="text-3xl font-black text-primary">{profile?.streak || 0} Days</p>
          </div>
          <div className="bg-white/50 backdrop-blur-sm p-6 rounded-3xl border border-white/20 shadow-sm">
            <p className="text-[10px] uppercase font-black tracking-widest text-on-surface-variant mb-1">Total Habits</p>
            <p className="text-3xl font-black text-tertiary">{profile?.habits || 0}</p>
          </div>
        </div>

        <button 
          onClick={onBack}
          className="px-12 py-5 bg-on-surface text-surface font-bold text-xl rounded-full shadow-xl hover:scale-105 active:scale-95 transition-all"
        >
          Continue Journey
        </button>
      </div>
    </main>
  );
};

// --- Main App ---

export default function App() {
  const [view, setView] = useState<View>('landing');
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [user, setUser] = useState<any>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [dreams, setDreams] = useState<Dream[]>([]);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [friends, setFriends] = useState<string[]>([]);
  /** 好友的 dreams，用于主页地图与进度对比（最多订阅 30 位好友） */
  const [friendsDreams, setFriendsDreams] = useState<Dream[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [selectedFriend, setSelectedFriend] = useState<UserProfile | null>(null);
  const [friendDreams, setFriendDreams] = useState<Dream[]>([]);
  const [friendFriends, setFriendFriends] = useState<string[]>([]);
  const [settingsType, setSettingsType] = useState<string | null>(null);
  const [activeDreamId, setActiveDreamId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedChatFriendId, setSelectedChatFriendId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [unreadMessageCount, setUnreadMessageCount] = useState(0);
  const [allUserMessages, setAllUserMessages] = useState<Message[]>([]);
  const [reflections, setReflections] = useState<Reflection[]>([]);
  const sentMessagesRef = React.useRef<Message[]>([]);
  const receivedMessagesRef = React.useRef<Message[]>([]);
  const chatThreadDir1Ref = React.useRef<Message[]>([]);
  const chatThreadDir2Ref = React.useRef<Message[]>([]);
  const [chatReturnView, setChatReturnView] = useState<View>('chats');

  const activeDream = dreams.find(d => d.id === activeDreamId) || dreams[0];

  const persistShowcasedDream = async (dreamId: string) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, 'users', user.uid), { showcasedDreamId: dreamId });
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, 'users/showcasedDreamId');
    }
  };

  const handleSelectShowcasedDream = (dreamId: string) => {
    setActiveDreamId(dreamId);
    void persistShowcasedDream(dreamId);
  };

  const chatParticipantIds = useMemo(() => {
    if (!user) return [];
    const ids = new Set<string>(friends);
    allUserMessages.forEach((m) => {
      const other = m.senderId === user.uid ? m.receiverId : m.senderId;
      if (other && other !== user.uid) ids.add(other);
    });
    return Array.from(ids);
  }, [user, friends, allUserMessages]);

  /** 他人主页可看的动态：尊重对方 visibility；public 全员；friends 需当前用户已关注对方 */
  const friendVisibleMoments = useMemo(() => {
    if (!selectedFriend || !user) {
      return { posts: [] as Post[], blocked: null as 'private' | 'friends_only' | null };
    }
    const f = selectedFriend;
    const vis = f.settings?.visibility ?? 'public';
    if (vis === 'private') return { posts: [], blocked: 'private' as const };
    if (vis === 'friends' && !friends.includes(f.uid)) {
      return { posts: [], blocked: 'friends_only' as const };
    }
    const list = posts
      .filter((p) => p.uid === f.uid)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return { posts: list, blocked: null };
  }, [selectedFriend, user, friends, posts]);

  useEffect(() => {
    const onWindowError = (event: ErrorEvent) => {
      setRuntimeError(event.message || 'Unknown script error');
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const message =
        reason instanceof Error
          ? reason.message
          : typeof reason === 'string'
            ? reason
            : JSON.stringify(reason);
      setRuntimeError(`Unhandled promise rejection: ${message}`);
    };
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    return () => {
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setFriendsDreams([]);
      return;
    }
    if (friends.length === 0) {
      setFriendsDreams([]);
      return;
    }
    const uids = friends.slice(0, 30);
    const friendsDreamsQuery = query(collection(db, 'dreams'), where('uid', 'in', uids));
    const unsub = onSnapshot(
      friendsDreamsQuery,
      (snap) => {
        setFriendsDreams(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Dream)));
      },
      (e) => {
        console.error('Friends dreams fetch error:', e);
        handleFirestoreError(e, OperationType.GET, 'dreams/friends');
      }
    );
    return () => unsub();
  }, [user, friends]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      console.log("Auth state changed:", u ? `User: ${u.uid}` : "No user");
      setUser(u);
      if (!u) {
        setProfile(null);
        setDreams([]);
        setReflections([]);
        setFriends([]);
        setView('landing');
        setLoading(false);
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) return;

    // Fetch Profile
    const profileRef = doc(db, 'users', user.uid);
    const unsubProfile = onSnapshot(profileRef, (docSnap) => {
      console.log("Profile snapshot received:", docSnap.exists());
      if (docSnap.exists()) {
        const data = docSnap.data() as UserProfile;
        
        // Streak reset logic
        if (data.lastCheckIn) {
          const lastDate = new Date(data.lastCheckIn).toISOString().split('T')[0];
          const today = new Date().toISOString().split('T')[0];
          const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
          
          if (lastDate !== today && lastDate !== yesterday) {
            console.log("Streak reset: missed a day");
            updateDoc(profileRef, { streak: 0 }).catch(e => handleFirestoreError(e, OperationType.UPDATE, 'users'));
          }
        }
        
        setProfile(data);
      } else {
        console.log("Creating new profile for user:", user.uid);
        // Initialize Profile
        const newProfile: UserProfile = {
          uid: user.uid,
          name: user.displayName || "Explorer",
          email: user.email || "",
          avatar: user.photoURL || `https://picsum.photos/seed/${user.uid}/200/200`,
          level: 1,
          streak: 0,
          journeys: 0,
          habits: 0,
          badges: 0
        };
        setDoc(profileRef, newProfile).catch(e => handleFirestoreError(e, OperationType.WRITE, 'users'));
      }
      setLoading(false);
    }, (e) => {
      console.error("Profile fetch error:", e);
      setLoading(false);
      handleFirestoreError(e, OperationType.GET, 'users');
    });

    // Fetch Dreams
    const dreamsQuery = query(collection(db, 'dreams'), where('uid', '==', user.uid));
    const unsubDreams = onSnapshot(dreamsQuery, (snap) => {
      const d = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Dream));
      console.log("Dreams snapshot received, count:", d.length);
      setDreams(d);
      
      if (d.length === 0) {
        setActiveDreamId(null);
      } else if (!activeDreamId || !d.some((dream) => dream.id === activeDreamId)) {
        setActiveDreamId(d[0].id);
      }

      // Fix: Ensure new users (0 dreams) transition from landing to create
      // and returning users transition from landing to dashboard
      if (view === 'landing') {
        console.log("Redirecting from landing based on dreams count:", d.length);
        if (d.length === 0) {
          setView('create');
        } else {
          setView('dashboard');
        }
      } else if (d.length === 0 && view === 'dashboard') {
        setView('create');
      }
    }, (e) => {
      console.error("Dreams fetch error:", e);
      setLoading(false);
      handleFirestoreError(e, OperationType.GET, 'dreams');
    });

    const reflectionsQuery = query(collection(db, 'users', user.uid, 'reflections'));
    const unsubReflections = onSnapshot(
      reflectionsQuery,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Reflection));
        rows.sort(
          (a, b) =>
            new Date(getReflectionCreatedAt(b)).getTime() -
            new Date(getReflectionCreatedAt(a)).getTime()
        );
        setReflections(rows);
      },
      (e) => {
        // Do not crash the whole app when reflections read is denied/misconfigured.
        console.error('Reflections listener error:', e);
        setReflections([]);
      }
    );

    // Fetch All Users (for Friends)
    const usersQuery = collection(db, 'users');
    const unsubUsers = onSnapshot(usersQuery, (snap) => {
      setAllUsers(snap.docs.map(doc => doc.data() as UserProfile));
    }, (e) => handleFirestoreError(e, OperationType.GET, 'users'));

    // Fetch Friends List
    const friendsQuery = collection(db, 'users', user.uid, 'friends');
    const unsubFriends = onSnapshot(friendsQuery, (snap) => {
      setFriends(snap.docs.map(doc => doc.id));
    }, (e) => handleFirestoreError(e, OperationType.GET, 'users/friends'));

    // Fetch Posts
    const postsQuery = query(collection(db, 'posts'));
    const unsubPosts = onSnapshot(postsQuery, (snap) => {
      const p = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Post));
      console.log("Posts snapshot received, total count:", p.length);
      setPosts(p.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()));
    }, (e) => {
      console.error("Posts fetch error:", e);
      handleFirestoreError(e, OperationType.GET, 'posts');
    });

    return () => {
      unsubProfile();
      unsubDreams();
      unsubReflections();
      unsubUsers();
      unsubFriends();
      unsubPosts();
    };
  }, [user]);

  useEffect(() => {
    if (dreams.length === 0) {
      if (activeDreamId !== null) setActiveDreamId(null);
      return;
    }
    const preferredId = profile?.showcasedDreamId;
    if (preferredId && dreams.some((dream) => dream.id === preferredId)) {
      if (activeDreamId !== preferredId) setActiveDreamId(preferredId);
      return;
    }
    if (activeDreamId && dreams.some((dream) => dream.id === activeDreamId)) return;
    setActiveDreamId(dreams[0].id);
  }, [dreams, profile?.showcasedDreamId, activeDreamId]);

  // Fetch Friend's Dreams when selected
  useEffect(() => {
    if (!selectedFriend) {
      setFriendDreams([]);
      return;
    }

    const dreamsQuery = query(collection(db, 'dreams'), where('uid', '==', selectedFriend.uid));
    const unsubFriendDreams = onSnapshot(dreamsQuery, (snap) => {
      setFriendDreams(snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Dream)));
    }, (e) => handleFirestoreError(e, OperationType.GET, 'dreams'));

    const friendsRef = collection(db, 'users', selectedFriend.uid, 'friends');
    const unsubFriendFriends = onSnapshot(friendsRef, (snap) => {
      setFriendFriends(snap.docs.map((d) => (d.data().friendUid as string) || d.id));
    }, (e) => handleFirestoreError(e, OperationType.GET, 'users/friends'));

    return () => {
      unsubFriendDreams();
      unsubFriendFriends();
    };
  }, [selectedFriend]);

  const handleLaunch = async (title: string, habit: string, targetDays: number, dailyProgressIncrement: number, dailyStepGoal: number) => {
    if (!user) return;
    const createdAt = new Date().toISOString();
    try {
      const dreamRef = await addDoc(collection(db, 'dreams'), {
        uid: user.uid,
        title,
        habit,
        progress: 0,
        icon: 'MapIcon',
        color: 'bg-primary/10 text-primary',
        createdAt,
        targetDays: normalizeTargetDays(targetDays),
        dailyProgressIncrement: normalizeDailyProgressIncrement(dailyProgressIncrement, targetDays),
        dailyStepGoal: normalizeDailyStepGoal(dailyStepGoal, targetDays),
        totalDistance: 100 + Math.floor(Math.random() * 400) // 100 to 500 km
      });

      await addDoc(collection(db, 'posts'), {
        uid: user.uid,
        userName: profile?.name || user.displayName || 'Explorer',
        userAvatar: profile?.avatar || user.photoURL || `https://picsum.photos/seed/${user.uid}/64/64`,
        content: `启动了「${habit}」habit，向「${title}」出发！`,
        image: null,
        file: null,
        audio: null,
        timestamp: createdAt,
        likes: []
      });

      setActiveDreamId(dreamRef.id);
      void persistShowcasedDream(dreamRef.id);
      setView('dashboard');
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, 'dreams/posts');
    }
  };

  useEffect(() => {
    console.log("App posts state updated, count:", posts.length, posts);
  }, [posts]);

  const handleUpdateProfile = async (data: Partial<UserProfile>) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, 'users', user.uid), data);
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, 'users');
    }
  };

  // 必须用 senderId+receiverId 双向查询：规则只允许读「我是发送方或接收方」的文档；
  // 仅按 chatId 查询时，Firestore 无法证明结果集满足规则，监听会失败或始终为空。
  useEffect(() => {
    if (!user || !selectedChatFriendId) {
      setMessages([]);
      return;
    }

    chatThreadDir1Ref.current = [];
    chatThreadDir2Ref.current = [];

    const mergeThread = () => {
      const map = new Map<string, Message>();
      [...chatThreadDir1Ref.current, ...chatThreadDir2Ref.current].forEach((m) => map.set(m.id, m));
      setMessages(
        [...map.values()].sort(
          (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
        )
      );
    };

    const uid = user.uid;
    const fid = selectedChatFriendId;

    const qOutgoing = query(
      collection(db, 'messages'),
      where('senderId', '==', uid),
      where('receiverId', '==', fid)
    );
    const qIncoming = query(
      collection(db, 'messages'),
      where('senderId', '==', fid),
      where('receiverId', '==', uid)
    );

    const unsub1 = onSnapshot(
      qOutgoing,
      (snap) => {
        chatThreadDir1Ref.current = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Message));
        mergeThread();
      },
      (e) => console.error('Chat messages (outgoing) listener:', e)
    );
    const unsub2 = onSnapshot(
      qIncoming,
      (snap) => {
        chatThreadDir2Ref.current = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Message));
        mergeThread();
      },
      (e) => console.error('Chat messages (incoming) listener:', e)
    );

    return () => {
      unsub1();
      unsub2();
      chatThreadDir1Ref.current = [];
      chatThreadDir2Ref.current = [];
    };
  }, [user, selectedChatFriendId]);

  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'messages'), where('receiverId', '==', user.uid), where('read', '==', false));
    const unsub = onSnapshot(q, (snap) => {
      setUnreadMessageCount(snap.size);
    });
    return () => unsub();
  }, [user]);

  useEffect(() => {
    if (!user) {
      sentMessagesRef.current = [];
      receivedMessagesRef.current = [];
      setAllUserMessages([]);
      return;
    }

    const mergeAllMessages = () => {
      const map = new Map<string, Message>();
      [...sentMessagesRef.current, ...receivedMessagesRef.current].forEach((m) => map.set(m.id, m));
      setAllUserMessages(
        [...map.values()].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      );
    };

    const q1 = query(collection(db, 'messages'), where('senderId', '==', user.uid));
    const q2 = query(collection(db, 'messages'), where('receiverId', '==', user.uid));

    const unsub1 = onSnapshot(q1, (snap1) => {
      sentMessagesRef.current = snap1.docs.map((d) => ({ id: d.id, ...d.data() } as Message));
      mergeAllMessages();
    });
    const unsub2 = onSnapshot(q2, (snap2) => {
      receivedMessagesRef.current = snap2.docs.map((d) => ({ id: d.id, ...d.data() } as Message));
      mergeAllMessages();
    });

    return () => {
      unsub1();
      unsub2();
      sentMessagesRef.current = [];
      receivedMessagesRef.current = [];
    };
  }, [user]);

  useEffect(() => {
    if (!user || !selectedChatFriendId || view !== 'chat') return;

    const unreadMessages = messages.filter(m => m.receiverId === user.uid && !m.read);
    unreadMessages.forEach(async (msg) => {
      try {
        await updateDoc(doc(db, 'messages', msg.id), { read: true });
      } catch (e) {
        console.error("Error marking message as read:", e);
      }
    });
  }, [messages, user, selectedChatFriendId, view]);

  const handleSendMessage = async (content: string) => {
    if (!user || !selectedChatFriendId) return;

    const chatId = [user.uid, selectedChatFriendId].sort().join('_');
    const newMessage = {
      chatId,
      senderId: user.uid,
      receiverId: selectedChatFriendId,
      content,
      timestamp: new Date().toISOString(),
      read: false
    };

    try {
      await addDoc(collection(db, 'messages'), newMessage);
    } catch (e: unknown) {
      console.error('Send message failed:', e);
      const code =
        e && typeof e === 'object' && 'code' in e ? String((e as { code: string }).code) : '';
      if (code === 'permission-denied') {
        window.alert(
          '消息发送被拒绝（permission-denied）。请在 Firebase 控制台打开当前应用使用的 Firestore 数据库（与 firebase-applet-config.json 里的 firestoreDatabaseId 一致），在 Rules 中为 messages 集合允许已登录用户 create（见项目里的 firestore.rules），并发布规则后再试。'
        );
      } else {
        window.alert(`发送失败：${e instanceof Error ? e.message : String(e)}`);
      }
      throw e;
    }

    // Message saved; create in-app notification and email notification task.
    const senderName = profile?.name || 'Explorer';
    try {
      const friendRef = doc(db, 'users', selectedChatFriendId);
      const friendSnap = await getDoc(friendRef);
      if (friendSnap.exists()) {
        const friendData = friendSnap.data() as UserProfile;
        const notification: Notification = {
          id: Math.random().toString(36).substr(2, 9),
          type: 'message',
          fromName: senderName,
          fromUid: user.uid,
          timestamp: new Date().toISOString(),
          read: false,
        };
        const updatedNotifications = [notification, ...(friendData.notifications || [])].slice(0, 50);
        await updateDoc(friendRef, { notifications: updatedNotifications });

        const recipientEmail = typeof friendData.email === 'string' ? friendData.email.trim() : '';
        const emailNotificationsEnabled = friendData.settings?.emailMessageNotifications !== false;
        if (recipientEmail && emailNotificationsEnabled) {
          const safePreview = content.trim().slice(0, 120);
          const subject = `${senderName} sent you a new message on Dream Journey`;
          const appLink = getShareBaseUrl();
          await addDoc(collection(db, 'mail'), {
            to: [recipientEmail],
            message: {
              subject,
              text:
                `${senderName} sent you a new message:\n\n` +
                `${safePreview || '(empty message)'}\n\n` +
                `Open Dream Journey to reply: ${appLink}`,
              html:
                `<p><strong>${senderName}</strong> sent you a new message:</p>` +
                `<blockquote style="margin:12px 0;padding:8px 12px;border-left:3px solid #6366f1;background:#f8fafc;">${safePreview || '(empty message)'}</blockquote>` +
                `<p><a href="${appLink}" target="_blank" rel="noopener noreferrer">Open Dream Journey to reply</a></p>`,
            },
          });
        }
      }
    } catch (err) {
      console.warn('Message saved but out-of-app notification update failed:', err);
    }
  };

  const recordProfileVisit = async (targetUser: UserProfile) => {
    if (!user || !profile || user.uid === targetUser.uid) return;
    
    try {
      const friendRef = doc(db, 'users', targetUser.uid);
      const friendDoc = await getDoc(friendRef);
      if (friendDoc.exists()) {
        const friendData = friendDoc.data() as UserProfile;
        const visitors = friendData.visitors || [];
        
        // Avoid duplicate recent visits from same user (within 5 minutes for testing)
        const lastVisit = visitors[0];
        if (!lastVisit || lastVisit.uid !== user.uid || (new Date().getTime() - new Date(lastVisit.timestamp).getTime() > 300000)) {
          const newVisitors = [
            {
              uid: user.uid,
              name: profile.name,
              avatar: profile.avatar,
              timestamp: new Date().toISOString()
            },
            ...visitors.filter(v => v.uid !== user.uid)
          ].slice(0, 50);
          
          const notifications = friendData.notifications || [];
          notifications.unshift({
            id: Math.random().toString(36).substr(2, 9),
            type: 'visit',
            fromName: profile.name,
            fromUid: user.uid,
            timestamp: new Date().toISOString(),
            read: false
          });

          console.log(`Recording visit to ${targetUser.name} from ${profile.name}`);
          await updateDoc(friendRef, { 
            visitors: newVisitors,
            notifications: notifications.slice(0, 50)
          });
        }
      }
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, 'users/visit');
    }
  };

  const handleFollowUser = async (friendUid: string) => {
    if (!user) return;
    const isFollowing = friends.includes(friendUid);
    const friendRef = doc(db, 'users', user.uid, 'friends', friendUid);

    try {
      if (isFollowing) {
        await deleteDoc(friendRef);
      } else {
        await setDoc(friendRef, {
          friendUid,
          addedAt: new Date().toISOString()
        });

        // Add follow notification to the other user
        if (profile) {
          const targetUserRef = doc(db, 'users', friendUid);
          const targetUserDoc = await getDoc(targetUserRef);
          if (targetUserDoc.exists()) {
            const targetData = targetUserDoc.data() as UserProfile;
            const notifications = targetData.notifications || [];
            notifications.unshift({
              id: Math.random().toString(36).substr(2, 9),
              type: 'follow',
              fromName: profile.name,
              fromUid: user.uid,
              timestamp: new Date().toISOString(),
              read: false
            });
            await updateDoc(targetUserRef, { notifications: notifications.slice(0, 50) });
          }
        }
      }
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, 'users/friends');
    }
  };

  const handleCheckIn = async (dreamId: string, reflection: string) => {
    if (!user || !profile) return;
    const dream = dreams.find(d => d.id === dreamId);
    if (!dream) return;
    
    const increment = getProgressIncrement(dream);
    const newProgress = Math.min(100, dream.progress + increment);
    const isCompleted = newProgress === 100 && dream.progress < 100;
    
    const today = new Date().toISOString().split('T')[0];
    const firstCheckInToday = profile.lastCheckIn?.split('T')[0] !== today;

    try {
      await updateDoc(doc(db, 'dreams', dreamId), {
        progress: newProgress,
        lastCheckIn: new Date().toISOString()
      });
      
      const updateData: any = {
        habits: profile.habits + 1,
        lastCheckIn: new Date().toISOString()
      };

      if (firstCheckInToday) {
        updateData.streak = profile.streak + 1;
      }

      if (isCompleted) {
        updateData.journeys = profile.journeys + 1;
        
        // Add completion notification
        const notifications = profile.notifications || [];
        notifications.unshift({
          id: Math.random().toString(36).substr(2, 9),
          type: 'completion',
          fromName: 'System',
          fromUid: 'system',
          timestamp: new Date().toISOString(),
          read: false,
          dreamTitle: dream.title
        });
        updateData.notifications = notifications;
      }

      await updateDoc(doc(db, 'users', user.uid), updateData);

      await addDoc(collection(db, 'users', user.uid, 'reflections'), {
        dreamId,
        dreamTitle: dream.title,
        reflection: reflection.trim(),
        createdAt: new Date().toISOString()
      });
      
      setActiveDreamId(dreamId);
      setView('success');
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, 'dreams/users');
    }
  };

  const handleAddPost = async (content: string, image?: string, file?: { name: string, url: string }, audio?: string) => {
    if (!user || !profile) {
      console.error("Cannot add post: user or profile missing", { user, profile });
      return;
    }
    let imageOut = image ?? undefined;
    if (image && image.startsWith('data:image')) {
      try {
        imageOut = await compressImageDataUrl(image);
        if (imageOut.length > MAX_FIRESTORE_FIELD_CHARS) {
          imageOut = await compressImageDataUrl(image, 960, 0.72);
        }
        if (imageOut.length > MAX_FIRESTORE_FIELD_CHARS) {
          imageOut = await compressImageDataUrl(image, 720, 0.65);
        }
      } catch {
        /* use raw */
      }
    }
    if (imageOut && imageOut.length > MAX_FIRESTORE_FIELD_CHARS) {
      window.alert('Image is still too large to save. Try another photo or shorten your text.');
      return;
    }
    if (file?.url && file.url.length > MAX_FIRESTORE_FIELD_CHARS) {
      window.alert('Attachment is too large for the database.');
      return;
    }
    if (audio && audio.length > MAX_FIRESTORE_FIELD_CHARS) {
      window.alert('Audio clip is too large. Try a shorter recording.');
      return;
    }
    try {
      const postData = {
        uid: user.uid,
        userName: profile.name,
        userAvatar: profile.avatar,
        content,
        image: imageOut ?? null,
        file: file || null,
        audio: audio || null,
        timestamp: new Date().toISOString(),
        likes: []
      };
      await addDoc(collection(db, 'posts'), postData);
    } catch (e) {
      console.error("Error adding post:", e);
      window.alert('Could not publish moment. If you attached a large file, try a smaller one.');
      handleFirestoreError(e, OperationType.CREATE, 'posts');
    }
  };

  const handleLikePost = async (postId: string) => {
    if (!user) return;
    const post = posts.find(p => p.id === postId);
    if (!post) return;

    const likes = [...post.likes];
    const index = likes.indexOf(user.uid);
    if (index > -1) {
      likes.splice(index, 1);
    } else {
      likes.push(user.uid);
    }

    try {
      await updateDoc(doc(db, 'posts', postId), { likes });
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, 'posts');
    }
  };

  const handleAddComment = async (postId: string, text: string) => {
    if (!user || !profile || !text.trim()) return;
    // Firestore 会丢弃 undefined，规则里 hasAll 含 userAvatar，缺字段会导致 permission-denied
    const userName = (profile.name || user.displayName || 'Explorer').slice(0, 100);
    const userAvatar =
      profile.avatar ||
      user.photoURL ||
      `https://picsum.photos/seed/${user.uid}/64/64`;
    try {
      await addDoc(collection(db, 'posts', postId, 'comments'), {
        uid: user.uid,
        userName,
        userAvatar,
        content: text.trim(),
        timestamp: new Date().toISOString(),
      });
    } catch (e: unknown) {
      console.error(e);
      const code =
        e && typeof e === 'object' && 'code' in e ? String((e as { code: string }).code) : '';
      if (code === 'permission-denied') {
        window.alert(
          '评论发送被拒绝。请确认已在 Firebase 控制台中为「当前 Firestore 数据库」（与 firebase-applet-config.json 里 firestoreDatabaseId 一致）发布 firestore.rules，且包含 posts/{postId}/comments 的 create 规则。'
        );
      } else {
        window.alert(`评论发送失败：${e instanceof Error ? e.message : String(e)}`);
      }
      throw e;
    }
  };

  const handleDeletePost = async (postId: string) => {
    if (!user) return;
    const post = posts.find((p) => p.id === postId);
    if (!post || post.uid !== user.uid) return;
    try {
      // Remove comments while the post doc still exists (rules use post author for cleanup).
      try {
        const commentsSnap = await getDocs(collection(db, 'posts', postId, 'comments'));
        let remaining = [...commentsSnap.docs];
        while (remaining.length > 0) {
          const batch = writeBatch(db);
          remaining.splice(0, 450).forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      } catch (err) {
        console.warn('Comment cleanup skipped', err);
      }
      await deleteDoc(doc(db, 'posts', postId));
    } catch (e: unknown) {
      console.error(e);
      const code = e && typeof e === 'object' && 'code' in e ? String((e as { code: string }).code) : '';
      const hint =
        code === 'permission-denied'
          ? ' If this persists: Firebase Console → Firestore → select the SAME database as in firebase-applet-config (firestoreDatabaseId) → Rules → allow delete on /posts for author uid, and deploy rules.'
          : '';
      window.alert(`Could not delete moment.${hint}`);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface">
        <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (runtimeError) {
    return (
      <main className="min-h-screen bg-surface px-6 py-16 flex items-center justify-center">
        <div className="max-w-xl w-full rounded-3xl border border-error/30 bg-error/5 p-6 space-y-3">
          <h1 className="text-xl font-extrabold text-error">应用运行异常（已阻止白屏）</h1>
          <p className="text-sm text-on-surface-variant break-words">{runtimeError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-full bg-primary text-on-primary font-bold text-sm"
          >
            重新加载页面
          </button>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-surface font-body selection:bg-primary-container selection:text-on-primary-container">
      <AnimatePresence mode="wait">
          <motion.div
            key={view}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.4, ease: "easeOut" }}
          >
            {view === 'landing' && <LandingView onStart={() => setView('create')} />}
            {view === 'create' && (
              <CreateView
                onLaunch={handleLaunch}
                onCancel={dreams.length > 0 ? () => setView('dashboard') : undefined}
              />
            )}
            {view === 'dashboard' && (
              <DashboardView
                profile={profile}
                dreams={dreams}
                reflections={reflections}
                friendUids={friends}
                friendsDreams={friendsDreams}
                allUsers={allUsers}
                onCheckIn={handleCheckIn}
                activeDreamId={activeDreamId}
                onSelectActiveDream={handleSelectShowcasedDream}
                onAddDream={() => setView('create')}
              />
            )}
            {view === 'success' && <SuccessView profile={profile} dreams={activeDream ? [activeDream] : dreams} onBack={() => setView('dashboard')} />}
            {view === 'feed' && (
              <FeedView 
                profile={profile} 
                posts={posts}
                allUsers={allUsers}
                onAddPost={handleAddPost} 
                onLikePost={handleLikePost}
                onDeletePost={handleDeletePost}
                onAddComment={handleAddComment}
              />
            )}
            {view === 'badges' && <BadgesDetailView profile={profile} onBack={() => setView('profile')} />}
            {view === 'dreams' && <DreamsView profile={profile} dreams={dreams} onAddDream={() => setView('create')} onCheckIn={handleCheckIn} onSelectDream={(d) => {
              handleSelectShowcasedDream(d.id);
              setView('dashboard');
            }} />}
            {view === 'chats' && user && (
              <ChatsListView 
                users={allUsers} 
                messages={allUserMessages} 
                currentUserUid={user.uid}
                chatParticipantIds={chatParticipantIds}
                onSelectChat={(f) => {
                  setChatReturnView('chats');
                  setSelectedFriend(f);
                  setSelectedChatFriendId(f.uid);
                  setView('chat');
                }}
              />
            )}
            {view === 'friends' && (
              <FriendsView 
                users={allUsers} 
                friends={friends}
                onFollow={handleFollowUser} 
                onSelectFriend={async (f) => {
                  setSelectedFriend(f);
                  setView('friend-detail');
                  await recordProfileVisit(f);
                }}
                onStartChat={(f) => {
                  setChatReturnView('friends');
                  setSelectedFriend(f);
                  setSelectedChatFriendId(f.uid);
                  setView('chat');
                }}
              />
            )}
            {view === 'friend-detail' && selectedFriend && (
              <FriendDetailView 
                friend={selectedFriend} 
                dreams={friendDreams} 
                friendFriends={friendFriends}
                allUsers={allUsers}
                friendPosts={friendVisibleMoments.posts}
                momentsBlocked={friendVisibleMoments.blocked}
                viewerProfile={profile}
                onBack={() => setView('friends')} 
                onSendGift={async (giftType) => {
                  if (user && profile) {
                    try {
                      const friendRef = doc(db, 'users', selectedFriend.uid);
                      const friendDoc = await getDoc(friendRef);
                      if (friendDoc.exists()) {
                        const friendData = friendDoc.data() as UserProfile;
                        const notifications = friendData.notifications || [];
                        notifications.unshift({
                          id: Math.random().toString(36).substr(2, 9),
                          type: 'gift',
                          fromName: profile.name,
                          fromUid: user.uid,
                          timestamp: new Date().toISOString(),
                          read: false,
                          giftType
                        });
                        console.log(`Sending gift ${giftType} to ${selectedFriend.name}`);
                        await updateDoc(friendRef, { notifications: notifications.slice(0, 50) });
                      }
                    } catch (e) {
                      handleFirestoreError(e, OperationType.UPDATE, 'users/gift');
                    }
                  }
                }}
                onSelectFriend={async (f) => {
                  setSelectedFriend(f);
                  setView('friend-detail');
                  await recordProfileVisit(f);
                }}
                onStartChat={() => {
                  setChatReturnView('friend-detail');
                  setSelectedChatFriendId(selectedFriend.uid);
                  setView('chat');
                }}
                onLikePost={handleLikePost}
                onAddComment={handleAddComment}
              />
            )}
            {view === 'chat' && selectedFriend && (
              <ChatView 
                friend={selectedFriend}
                messages={messages}
                onSendMessage={handleSendMessage}
                onBack={() => setView(chatReturnView)}
              />
            )}
            {view === 'profile' && (
              <ProfileView 
                profile={profile} 
                dreams={dreams}
                reflections={reflections}
                onOpenSettings={(type) => {
                  if (type === 'badges') {
                    setView('badges');
                  } else {
                    setSettingsType(type);
                    setView('settings');
                    // Mark notifications as read if opening notifications
                    if (type === 'notifications' && profile?.notifications?.some(n => !n.read)) {
                      const updatedNotifications = profile.notifications.map(n => ({ ...n, read: true }));
                      handleUpdateProfile({ notifications: updatedNotifications });
                    }
                  }
                }} 
              />
            )}
            {view === 'settings' && settingsType && (
              <SettingsDetailView 
                type={settingsType} 
                profile={profile}
                onBack={() => setView('profile')} 
                onUpdateProfile={handleUpdateProfile}
              />
            )}
          </motion.div>
        </AnimatePresence>

        {(view === 'dashboard' || view === 'success' || view === 'dreams' || view === 'friends' || view === 'profile' || view === 'settings' || view === 'feed' || view === 'badges' || view === 'chats') && (
          <BottomNav 
            activeView={(view === 'settings' || view === 'badges') ? 'profile' : view} 
            setView={setView} 
            notificationCount={profile?.notifications?.filter(n => !n.read).length || 0}
            unreadMessageCount={unreadMessageCount}
          />
        )}
    </div>
  );
}
