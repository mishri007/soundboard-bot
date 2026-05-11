const http = require('http');
http.createServer((req, res) => res.end('Bot is running!')).listen(process.env.PORT || 3000);
const { Client, GatewayIntentBits, SlashCommandBuilder, REST, Routes } = require('discord.js');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
  getVoiceConnection,
} = require('@discordjs/voice');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

// ==============================
// إعدادات البوت
// ==============================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// ==============================
// أصوات السوند بورد (ID من ديسكورد)
// أضف أصواتك هنا: { name: 'اسم', id: 'الـ ID' }
// ==============================
const SOUNDBOARD_SOUNDS = [
  { name: 'المصري-زي', id: '1412107597783236688' },
  // أضف المزيد هنا:
  // { name: 'اسم-الصوت', id: 'الـ ID' },
];

// مجلد الأصوات المحلية
const SOUNDS_DIR = path.join(__dirname, 'sounds');
if (!fs.existsSync(SOUNDS_DIR)) {
  fs.mkdirSync(SOUNDS_DIR, { recursive: true });
}

// دالة لجلب الأصوات المحلية
function getLocalSounds() {
  const validExtensions = ['.mp3', '.ogg', '.wav', '.flac'];
  return fs.readdirSync(SOUNDS_DIR)
    .filter(file => validExtensions.includes(path.extname(file).toLowerCase()))
    .map(file => ({
      name: path.basename(file, path.extname(file)),
      type: 'local',
      path: path.join(SOUNDS_DIR, file),
    }));
}

// دالة لجلب كل الأصوات (محلية + سوند بورد)
function getAllSounds() {
  const local = getLocalSounds().map(s => ({ ...s, type: 'local' }));
  const soundboard = SOUNDBOARD_SOUNDS.map(s => ({ ...s, type: 'soundboard' }));
  return [...soundboard, ...local];
}

// رابط صوت السوند بورد من ديسكورد
function getSoundboardUrl(soundId) {
  return `https://cdn.discordapp.com/soundboard-sounds/${soundId}`;
}

// ==============================
// تسجيل الأوامر
// ==============================
async function registerCommands() {
  const allSounds = getAllSounds();
  const soundChoices = allSounds.slice(0, 25).map(s => ({ name: s.name, value: s.name }));

  const commands = [
    new SlashCommandBuilder()
      .setName('play')
      .setDescription('🔊 شغّل صوت من السوند بورد')
      .addStringOption(option =>
        option.setName('sound')
          .setDescription('اسم الصوت')
          .setRequired(true)
          .addChoices(...soundChoices)
      ),

    new SlashCommandBuilder()
      .setName('sounds')
      .setDescription('📋 اعرض قائمة الأصوات المتاحة'),

    new SlashCommandBuilder()
      .setName('stop')
      .setDescription('⏹ وقّف الصوت الحالي'),

    new SlashCommandBuilder()
      .setName('join')
      .setDescription('📞 خلّي البوت يدخل معك الفويس شانل'),

    new SlashCommandBuilder()
      .setName('leave')
      .setDescription('🚪 اطرد البوت من الفويس شانل'),

    new SlashCommandBuilder()
      .setName('volume')
      .setDescription('🔉 تحكم في مستوى الصوت (1-100)')
      .addIntegerOption(option =>
        option.setName('level')
          .setDescription('مستوى الصوت')
          .setRequired(true)
          .setMinValue(1)
          .setMaxValue(100)
      ),
  ].map(cmd => cmd.toJSON());

  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

  try {
    console.log('⏳ جاري تسجيل الأوامر...');
    await rest.put(
      Routes.applicationCommands(process.env.CLIENT_ID),
      { body: commands }
    );
    console.log('✅ تم تسجيل الأوامر بنجاح!');
  } catch (error) {
    console.error('❌ خطأ في تسجيل الأوامر:', error);
  }
}

// ==============================
// متغيرات الحالة
// ==============================
const guildVolumes = new Map();
const audioPlayers = new Map();

function getVolume(guildId) {
  return (guildVolumes.get(guildId) ?? 80) / 100;
}

// ==============================
// دالة الانضمام للفويس
// ==============================
async function joinVoice(interaction) {
  const voiceChannel = interaction.member.voice?.channel;
  if (!voiceChannel) return null;

  let connection = getVoiceConnection(interaction.guildId);
  if (!connection) {
    connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: interaction.guildId,
      adapterCreator: interaction.guild.voiceAdapterCreator,
      selfDeaf: false,
      selfMute: false,
    });

    connection.on('error', error => console.error('❌ خطأ في الاتصال:', error));

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 30_000);
    } catch (err) {
      console.error('❌ فشل الاتصال بالفويس:', err);
      connection.destroy();
      return null;
    }
  }

  let player = audioPlayers.get(interaction.guildId);
  if (!player) {
    player = createAudioPlayer();
    audioPlayers.set(interaction.guildId, player);
    connection.subscribe(player);
    player.on('error', error => console.error('❌ خطأ في التشغيل:', error));
  }

  return { connection, player };
}

// ==============================
// معالج الأوامر
// ==============================
client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;

  const { commandName } = interaction;

  // ========================
  // أمر /play
  // ========================
  if (commandName === 'play') {
    const soundName = interaction.options.getString('sound');
    const member = interaction.member;

    // قايمة اليوزرات المسموح لهم
    const ALLOWED_USERS = [
      '788513709067862016',
      '452237036330680320',
    ];

    if (!ALLOWED_USERS.includes(interaction.user.id)) {
      return interaction.reply({ content: '❌ ما عندك صلاحية تشغيل الأصوات!', ephemeral: true });
    }

    if (!member.voice?.channel) {
      return interaction.reply({ content: '❌ لازم تكون في فويس شانل أول!', ephemeral: true });
    }

    await interaction.deferReply();

    try {
      const voiceResult = await joinVoice(interaction);
      if (!voiceResult) {
        return interaction.editReply('❌ ما قدر يتصل بالفويس شانل. تأكد إن البوت عنده صلاحية الدخول.');
      }
      const { player } = voiceResult;
      const allSounds = getAllSounds();
      const sound = allSounds.find(s => s.name === soundName);

      if (!sound) {
        return interaction.editReply(`❌ ما لقيت صوت باسم **${soundName}**`);
      }

      let resource;

      if (sound.type === 'soundboard') {
        const url = getSoundboardUrl(sound.id);
        resource = createAudioResource(url, { inlineVolume: true });
      } else {
        resource = createAudioResource(sound.path, { inlineVolume: true });
      }

      resource.volume?.setVolume(getVolume(interaction.guildId));
      player.play(resource);

      await interaction.editReply(`🔊 يشغّل: **${sound.name}**`);

    } catch (error) {
      console.error('خطأ:', error);
      await interaction.editReply('❌ صار خطأ أثناء التشغيل.');
    }
  }

  // ========================
  // أمر /sounds
  // ========================
  else if (commandName === 'sounds') {
    const allSounds = getAllSounds();

    if (allSounds.length === 0) {
      return interaction.reply({ content: '📭 ما في أصوات!', ephemeral: true });
    }

    const list = allSounds.map((s, i) => {
      const icon = s.type === 'soundboard' ? '🎵' : '📁';
      return `\`${i + 1}.\` ${icon} **${s.name}**`;
    }).join('\n');

    interaction.reply({
      embeds: [{
        title: '🎵 السوند بورد',
        description: list,
        color: 0x5865F2,
        footer: { text: `${allSounds.length} صوت • 🎵 ديسكورد | 📁 محلي` },
      }],
      ephemeral: true,
    });
  }

  // ========================
  // أمر /join
  // ========================
  else if (commandName === 'join') {
    const voiceChannel = interaction.member.voice?.channel;
    if (!voiceChannel) {
      return interaction.reply({ content: '❌ أنت مو في فويس شانل!', ephemeral: true });
    }

    let connection = getVoiceConnection(interaction.guildId);
    if (connection) {
      return interaction.reply({ content: '✅ أنا أصلاً معك!', ephemeral: true });
    }

    connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: interaction.guildId,
      adapterCreator: interaction.guild.voiceAdapterCreator,
      selfDeaf: false,
    });

    await entersState(connection, VoiceConnectionStatus.Ready, 10_000);

    const player = createAudioPlayer();
    audioPlayers.set(interaction.guildId, player);
    connection.subscribe(player);
    player.on('error', error => console.error('❌ خطأ:', error));

    interaction.reply(`✅ دخلت **${voiceChannel.name}**!`);
  }

  // ========================
  // أمر /stop
  // ========================
  else if (commandName === 'stop') {
    const player = audioPlayers.get(interaction.guildId);
    if (player && player.state.status !== AudioPlayerStatus.Idle) {
      player.stop();
      interaction.reply('⏹ تم إيقاف الصوت');
    } else {
      interaction.reply({ content: '❌ ما في شيء يشتغل حالياً', ephemeral: true });
    }
  }

  // ========================
  // أمر /leave
  // ========================
  else if (commandName === 'leave') {
    const connection = getVoiceConnection(interaction.guildId);
    if (connection) {
      const player = audioPlayers.get(interaction.guildId);
      if (player) { player.stop(); audioPlayers.delete(interaction.guildId); }
      connection.destroy();
      interaction.reply('👋 مع السلامة!');
    } else {
      interaction.reply({ content: '❌ البوت مو في فويس شانل', ephemeral: true });
    }
  }

  // ========================
  // أمر /volume
  // ========================
  else if (commandName === 'volume') {
    const level = interaction.options.getInteger('level');
    guildVolumes.set(interaction.guildId, level);

    const player = audioPlayers.get(interaction.guildId);
    if (player?.state?.resource?.volume) {
      player.state.resource.volume.setVolume(level / 100);
    }

    interaction.reply(`🔉 مستوى الصوت: **${level}%**`);
  }
});

// ==============================
// تشغيل البوت
// ==============================
client.once('ready', async () => {
  console.log(`✅ البوت شتغل: ${client.user.tag}`);
  await registerCommands();
});

client.login(process.env.DISCORD_TOKEN);
