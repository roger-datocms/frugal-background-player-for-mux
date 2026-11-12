#!/usr/bin/env bash
# Generates the HLS test streams into test/fixtures/ with ffmpeg (needs libx264 and AAC).
# They are synthetic test patterns, small enough to regenerate in seconds, so they are not committed.
set -euo pipefail
FIXTURES="$(dirname "$0")/../test/fixtures"
mkdir -p "$FIXTURES"
cd "$FIXTURES"
rm -rf loop30 loop10-cmaf short3 portrait10 long45 gap15 hole3
mkdir -p loop30 loop10-cmaf short3 portrait10 long45 gap15/v0 hole3/v0

# Keyframes every 5 s (150 frames at 30 fps) so every segment is exactly 5 s, like Mux's.
ENCODE=(-c:v libx264 -preset veryfast -profile:v main -pix_fmt yuv420p -g 150 -keyint_min 150 -sc_threshold 0 -c:a aac -b:a 48k -ac 1)
HLS=(-f hls -hls_time 5 -hls_playlist_type vod -hls_flags independent_segments)

# 30 s, three renditions, MPEG-TS segments: the format of Mux "plus" assets.
ffmpeg -v error -y -f lavfi -i "testsrc2=size=1920x1080:rate=30" -f lavfi -i "sine=frequency=440:sample_rate=48000" -t 30 \
  -filter_complex "[0:v]split=3[a][b][c];[a]scale=480:270[v0];[b]scale=960:540[v1];[c]null[v2]" \
  -map "[v0]" -map 1:a -map "[v1]" -map 1:a -map "[v2]" -map 1:a "${ENCODE[@]}" \
  -b:v:0 150k -maxrate:v:0 180k -bufsize:v:0 300k -b:v:1 400k -maxrate:v:1 480k -bufsize:v:1 800k -b:v:2 900k -maxrate:v:2 1080k -bufsize:v:2 1800k \
  "${HLS[@]}" -hls_segment_filename "loop30/v%v/seg%d.ts" -master_pl_name master.m3u8 -var_stream_map "v:0,a:0 v:1,a:1 v:2,a:2" "loop30/v%v/index.m3u8"

# 10 s, two renditions, fragmented MP4 (CMAF) segments: the format of Mux "basic" and "premium" assets.
ffmpeg -v error -y -f lavfi -i "testsrc2=size=1280x720:rate=30" -f lavfi -i "sine=frequency=660:sample_rate=48000" -t 10 \
  -filter_complex "[0:v]split=2[a][b];[a]scale=640:360[v0];[b]null[v1]" \
  -map "[v0]" -map 1:a -map "[v1]" -map 1:a "${ENCODE[@]}" \
  -b:v:0 200k -maxrate:v:0 240k -bufsize:v:0 400k -b:v:1 600k -maxrate:v:1 720k -bufsize:v:1 1200k \
  "${HLS[@]}" -hls_segment_type fmp4 -hls_fmp4_init_filename "init.mp4" -hls_segment_filename "loop10-cmaf/v%v/seg%d.m4s" -master_pl_name master.m3u8 -var_stream_map "v:0,a:0 v:1,a:1" "loop10-cmaf/v%v/index.m3u8"

# 3 s, one rendition: shorter than one segment.
ffmpeg -v error -y -f lavfi -i "testsrc2=size=640x360:rate=30" -f lavfi -i "sine=frequency=880:sample_rate=48000" -t 3 \
  -map 0:v -map 1:a "${ENCODE[@]}" -b:v 200k \
  "${HLS[@]}" -hls_segment_filename "short3/v%v/seg%d.ts" -master_pl_name master.m3u8 -var_stream_map "v:0,a:0" "short3/v%v/index.m3u8"

# 10 s portrait, two renditions.
ffmpeg -v error -y -f lavfi -i "testsrc2=size=720x1280:rate=30" -f lavfi -i "sine=frequency=550:sample_rate=48000" -t 10 \
  -filter_complex "[0:v]split=2[a][b];[a]scale=360:640[v0];[b]null[v1]" \
  -map "[v0]" -map 1:a -map "[v1]" -map 1:a "${ENCODE[@]}" \
  -b:v:0 200k -maxrate:v:0 240k -bufsize:v:0 400k -b:v:1 500k -maxrate:v:1 600k -bufsize:v:1 1000k \
  "${HLS[@]}" -hls_segment_filename "portrait10/v%v/seg%d.ts" -master_pl_name master.m3u8 -var_stream_map "v:0,a:0 v:1,a:1" "portrait10/v%v/index.m3u8"

# 45 s, one rendition: longer than the 30 s back buffer, so a loop too big to keep exercises trimming and wrapping.
ffmpeg -v error -y -f lavfi -i "testsrc2=size=640x360:rate=30" -f lavfi -i "sine=frequency=330:sample_rate=48000" -t 45 \
  -map 0:v -map 1:a "${ENCODE[@]}" -b:v 200k \
  "${HLS[@]}" -hls_segment_filename "long45/v%v/seg%d.ts" -master_pl_name master.m3u8 -var_stream_map "v:0,a:0" "long45/v%v/index.m3u8"

# 15 s in three separately encoded segments, with holes in the timestamps: 0.2 s before the second, 0.8 s before the
# third. Odd packagers produce such holes; players must play across them.
OFFSETS=(0 5.2 11)
for index in 0 1 2; do
  ffmpeg -v error -y -f lavfi -i "testsrc2=size=640x360:rate=30" -t 5 -c:v libx264 -preset veryfast -profile:v main -pix_fmt yuv420p \
    -g 150 -bf 0 -b:v 200k -output_ts_offset "${OFFSETS[$index]}" -muxdelay 0 -f mpegts "gap15/v0/seg$index.ts"
done
printf '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=250000,RESOLUTION=640x360,CODECS="avc1.4d401e"\nv0/index.m3u8\n' > gap15/master.m3u8
printf '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:5.2,\nseg0.ts\n#EXTINF:5.8,\nseg1.ts\n#EXTINF:5,\nseg2.ts\n#EXT-X-ENDLIST\n' > gap15/v0/index.m3u8

# Two segments with a 3 s hole in the media between them. Engines must play past it.
for index in 0 1; do
  ffmpeg -v error -y -f lavfi -i "testsrc2=size=640x360:rate=30" -t 5 -c:v libx264 -preset veryfast -profile:v main -pix_fmt yuv420p \
    -g 150 -bf 0 -b:v 200k -output_ts_offset "$((index * 8))" -muxdelay 0 -f mpegts "hole3/v0/seg$index.ts"
done
printf '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=250000,RESOLUTION=640x360,CODECS="avc1.4d401e"\nv0/index.m3u8\n' > hole3/master.m3u8
printf '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:8\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:8,\nseg0.ts\n#EXTINF:5,\nseg1.ts\n#EXT-X-ENDLIST\n' > hole3/v0/index.m3u8

# A still frame of the 30 s loop, as a custom poster.
ffmpeg -v error -y -f lavfi -i "testsrc2=size=960x540:rate=30" -frames:v 1 poster.jpg

du -sh loop30 loop10-cmaf short3 portrait10 long45 gap15 hole3
