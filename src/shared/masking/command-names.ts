// The names of commands that end the value of a secret (value-end.ts, worfy-polish ticket 618): the usual ones of sh, bash, zsh, git,
// containers, package managers, databases, the network, cmd and PowerShell with its aliases. A list, for a word that only may be a
// command (`&rain`, `;deploy --all`) is as likely a piece of a password, and stays hidden.

const words = (list: string): ReadonlySet<string> => new Set(list.trim().split(/\s+/))

/** Names of two letters that run something a person must see: in small letters, or with more behind them. More of them would open random passwords. */
const SHORT = words('rm mv cp dd sh ln nc ps su cd ls vi gh py')

/** Names no one takes for a word of a password, in any letter case: cmd and PowerShell know none. */
const NAMES = words(`
  bash zsh ksh csh tcsh pwsh powershell cmd busybox sudo doas env export unset alias unalias eval exec printf nohup setsid xargs tee exit
  rmdir mkdir mkfifo mktemp chmod chown chgrp chattr setfacl shred truncate rsync scp sftp ftp tftp unlink stat realpath readlink basename
  dirname pushd popd pwd grep egrep fgrep zgrep sed awk gawk uniq tac diff xxd hexdump base64 base32 md5 md5sum shasum sha1sum sha256sum
  sha512sum cksum tar gzip gunzip unzip bzip2 bunzip2 xzcat zstd zcat cpio 7za nano vim nvim emacs xdg-open pbcopy pbpaste xclip
  mkfs fdisk sfdisk gdisk parted umount fsck diskutil hdiutil losetup swapoff swapon lsblk wipefs cryptsetup mkswap diskpart chkdsk vssadmin
  bcdedit fsutil killall pkill pgrep htop timeout whoami uname uptime hostname lsof reboot shutdown halt poweroff logout init systemctl
  launchctl journalctl dmesg sysctl modprobe insmod rmmod lsmod crontab systemd-run useradd userdel usermod adduser deluser groupadd groupdel
  passwd chpasswd visudo chsh chroot getent dscl
  curl wget aria2c httpie ssh sshd sshpass ssh-keygen ssh-add ssh-copy-id telnet netcat ncat socat nmap traceroute netstat ifconfig iptables
  ip6tables nft ufw nslookup whois tcpdump openssl gpg gpg2 nginx apachectl arp mosh rclone ngrok cloudflared tailscale
  git svn gitk glab cmake gcc clang bazel gradle gradlew mvn javac node deno npm npx pnpm pnpx corepack tsc tsx vite vitest jest eslint python
  pip pipx conda virtualenv ruby irb perl php composer lua rustc rustup golang xcodebuild xcrun dotnet nuget msbuild elixir ghc
  docker docker-compose podman kubectl minikube skaffold terraform ansible ansible-playbook vagrant packer aws gcloud gsutil heroku vercel
  netlify wrangler flyctl doctl kubectx mysql mysqldump mysqladmin mariadb psql pg_dump pg_dumpall pg_restore createdb dropdb sqlite3 mongo
  mongosh mongodump mongorestore redis-cli redis-server
  apt apt-get apt-cache dpkg yum dnf rpm zypper pacman apk flatpak choco winget nix-env nix-shell osascript codesign spctl csrutil tmutil
  plutil softwareupdate caffeinate pmset networksetup fzf ffmpeg ffprobe pandoc tmux codex pm2 subl
  del ren dir xcopy robocopy attrib icacls cacls takeown reg regedit regsvr32 rundll32 schtasks tasklist taskkill netsh sfc dism wmic wscript
  cscript mshta certutil bitsadmin runas setx cls findstr ipconfig systeminfo wevtutil msiexec goto
  iex iwr irm icm gci gcm gps saps spps rni clc clear-host sls sal gal
  etcdctl rabbitmqctl rabbitmqadmin kustomize helmfile terragrunt pulumi k9s eksctl istioctl argocd kubeadm crictl nerdctl buildah supabase
  drush restic velero hdfs rmtrash mongoimport mongoexport cqlsh clickhouse-client zpool zfs lvremove vgremove pvremove btrfs mdadm
  dmsetup blkdiscard hdparm ipmitool gpasswd setenforce firewall-cmd nmcli hostnamectl loginctl sqlplus sqlcmd
`)

/** Names that are words as well, `summer&date&2024`, and the other short ones: commands only with a space and more of the line behind them. */
const WORDS = words(`
  if then elif else do done for while until case function
  ip sc rd ri ni mi ii 7z jq yq go at time date find cat kill make format copy move type start stop open install rename touch echo set call exit pause source trap
  sort cut head tail more less split join paste fold strings patch tree locate zip mount jobs wait sleep watch who top nice service login
  security ping route host dig http net where erase cipher code bat screen convert say defaults fish dash ash bun yarn brew java cargo swift
  helm kind ninja ant rake gem bundle poetry mix snap scoop port emerge railway claude tofu test read command explorer
  oc az wp vault consul nomad fly rails artisan wall
`)

/** `python3.11`, `mkfs.ext4`, `x1.ps1`, `Remove-Item`. */
const FORMS = [
  /^(?:python|pip|php|lua|gcc|clang)\d{1,2}(?:\.\d{1,2}){0,2}$/i,
  /^mkfs\.\w{2,8}$/,
  /^\w[\w.+-]*\.(?:exe|bat|cmd|ps1|vbs|sh)$/i,
  /^(?:add|backup|block|checkpoint|clear|compress|connect|convertfrom|convertto|copy|debug|disable|disconnect|dismount|enable|expand|export|foreach|format|get|grant|import|initialize|install|invoke|mount|move|new|optimize|out|protect|publish|read|receive|register|remove|rename|repair|reset|resize|resolve|restart|restore|resume|revoke|save|select|send|set|start|stop|suspend|sync|tee|test|trace|unblock|undo|uninstall|unlock|unprotect|unregister|update|wait|where|write)-[a-z]{3,40}$/i,
]

/** Whether `name` is the name of a command. `goesOn`: a space and more of the line stand behind it. */
export function isCommandName(name: string, goesOn: boolean): boolean {
  const lower = name.toLowerCase()
  return SHORT.has(name) || NAMES.has(lower) || (goesOn && (WORDS.has(lower) || SHORT.has(lower))) || FORMS.some((form) => form.test(name))
}
