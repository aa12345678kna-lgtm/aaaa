export class FFmpegFile {
  constructor(name, data) {
    this.name = name;
    this.data = data;
  }
}

export class FFmpegError extends Error {
  constructor(message, code = 'FFMPEG_ERROR') {
    super(message);
    this.name = 'FFmpegError';
    this.code = code;
  }
}
