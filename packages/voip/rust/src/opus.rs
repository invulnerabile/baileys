//! Standard Opus for the engine, from `opus1` (pure Rust, BSD-3-Clause, bit-exact with libopus
//! on SILK and hybrid streams). whatsapp-rust's own Opus adapter links libopus, which does not build
//! for wasm32, so without this a group participant or 1:1 peer sending standard Opus is silent.

use std::sync::atomic::{AtomicU8, Ordering};

use opus1::{
    Application, Bandwidth, Bitrate, Channels, OpusDecoder, OpusEncoder, SampleRate, Signal,
};
use wacore::voip::{
    ForeignAudioCodec, ForeignAudioCodecFactory, ForeignCodecError, packetize_opus_for_mlow,
};

/// The engine's PCM: 16 kHz mono, 60 ms frames.
const FRAME_SAMPLES: usize = 960;
/// Opus allows at most 120 ms in one packet.
const MAX_DECODED_SAMPLES: usize = 1_920;
/// Opus decodes or conceals in multiples of 2.5 ms (40 samples at 16 kHz).
const PLC_STEP: usize = 40;
const MAX_PACKET_BYTES: usize = 1_275;
/// Same encoder settings as whatsapp-rust's libopus adapter.
const BITRATE: std::num::NonZeroU32 = std::num::NonZeroU32::new(24_000).unwrap();
const COMPLEXITY: u8 = 5;
/// CELT in MLow's Opus escape, for music: well under one UDP packet per 60 ms frame.
const MUSIC_BITRATE: std::num::NonZeroU32 = std::num::NonZeroU32::new(64_000).unwrap();
const MUSIC_COMPLEXITY: u8 = 9;

/// How the audio we send is coded in a call that negotiated MLow.
#[derive(Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum AudioMode {
    /// MLow as WhatsApp's own clients use it.
    Voice = 0,
    /// MLow at its highest rate and without the silence detector.
    Music = 1,
    /// Opus CELT in MLow's escape.
    Opus = 2,
}

static AUDIO_MODE: AtomicU8 = AtomicU8::new(AudioMode::Voice as u8);

/// Applies to every call of the process, from its next frame on.
pub fn set_audio_mode(mode: AudioMode) {
    AUDIO_MODE.store(mode as u8, Ordering::Relaxed);
    wacore::voip::mlow::set_music_mode(mode != AudioMode::Voice);
}

pub struct OpusCodec {
    decoder: OpusDecoder,
    /// Built on the first `encode`: only the call-wide codec encodes, never a group participant's.
    encoder: Option<OpusEncoder>,
    /// Built on the first frame sent in `AudioMode::Opus`.
    music: Option<OpusEncoder>,
    scratch: Vec<i16>,
    packet: Vec<u8>,
}

impl OpusCodec {
    fn new() -> Option<Self> {
        let decoder = OpusDecoder::new(SampleRate::Hz16000, Channels::Mono)
            .inspect_err(|error| log::warn!("voip: Opus decoder unavailable: {error}"))
            .ok()?;
        Some(OpusCodec {
            decoder,
            encoder: None,
            music: None,
            scratch: vec![0; MAX_DECODED_SAMPLES],
            packet: vec![0; MAX_PACKET_BYTES],
        })
    }

    fn encoder(&mut self) -> Option<&mut OpusEncoder> {
        if self.encoder.is_none() {
            let mut encoder =
                OpusEncoder::new(SampleRate::Hz16000, Channels::Mono, Application::Voip)
                    .inspect_err(|error| log::warn!("voip: Opus encoder unavailable: {error}"))
                    .ok()?;
            encoder.set_bitrate(Bitrate::BitsPerSecond(BITRATE));
            encoder.set_complexity(COMPLEXITY).ok()?;
            encoder.set_dtx(true);
            self.encoder = Some(encoder);
        }
        self.encoder.as_mut()
    }

    fn music(&mut self) -> Option<&mut OpusEncoder> {
        if self.music.is_none() {
            // The escape only carries CELT, which this application always codes, and at most wideband.
            let mut encoder = OpusEncoder::new(
                SampleRate::Hz16000,
                Channels::Mono,
                Application::RestrictedLowDelay,
            )
            .inspect_err(|error| log::warn!("voip: Opus music encoder unavailable: {error}"))
            .ok()?;
            encoder.set_bitrate(Bitrate::BitsPerSecond(MUSIC_BITRATE));
            encoder.set_complexity(MUSIC_COMPLEXITY).ok()?;
            encoder.set_signal(Signal::Music);
            encoder.set_max_bandwidth(Bandwidth::Wideband);
            encoder.set_bandwidth(Some(Bandwidth::Wideband));
            self.music = Some(encoder);
        }
        self.music.as_mut()
    }
}

impl ForeignAudioCodec for OpusCodec {
    fn decode(&mut self, payload: &[u8], out: &mut Vec<i16>) -> Result<(), ForeignCodecError> {
        let decoded = self
            .decoder
            .decode_i16(payload, MAX_DECODED_SAMPLES, &mut self.scratch)
            .map_err(|_| ForeignCodecError::InvalidPayload)?;
        out.extend_from_slice(&self.scratch[..decoded]);
        Ok(())
    }

    fn conceal(&mut self, samples: usize, out: &mut Vec<i16>) {
        // Real packet-loss concealment from the decoder's state, in 2.5 ms steps; silence for
        // whatever it refuses.
        let start = out.len();
        let mut left = samples.div_ceil(PLC_STEP) * PLC_STEP;
        while left > 0 && out.len() - start < samples {
            let chunk = left.min(MAX_DECODED_SAMPLES);
            match self
                .decoder
                .decode_i16(&[], chunk, &mut self.scratch[..chunk])
            {
                Ok(produced) if produced > 0 => out.extend_from_slice(&self.scratch[..produced]),
                _ => break,
            }
            left -= chunk;
        }
        out.resize(start + samples, 0);
    }

    fn encode(&mut self, pcm: &[i16], out: &mut Vec<u8>) -> Result<(), ForeignCodecError> {
        if pcm.len() != FRAME_SAMPLES {
            return Err(ForeignCodecError::BadFrameSize);
        }
        let mut packet = std::mem::take(&mut self.packet);
        let encoder = self.encoder().ok_or(ForeignCodecError::BadFrameSize)?;
        let written = encoder.encode_i16(pcm, FRAME_SAMPLES, &mut packet);
        let result = match written {
            Ok(written) => {
                out.extend_from_slice(&packet[..written]);
                Ok(())
            }
            Err(_) => Err(ForeignCodecError::BadFrameSize),
        };
        self.packet = packet;
        result
    }

    fn encode_escape(&mut self, pcm: &[i16], out: &mut Vec<u8>) -> Result<(), ForeignCodecError> {
        if AUDIO_MODE.load(Ordering::Relaxed) != AudioMode::Opus as u8 || pcm.len() != FRAME_SAMPLES
        {
            return Err(ForeignCodecError::BadFrameSize);
        }
        let mut packet = std::mem::take(&mut self.packet);
        let written = self
            .music()
            .ok_or(ForeignCodecError::BadFrameSize)
            .and_then(|encoder| {
                encoder
                    .encode_i16(pcm, FRAME_SAMPLES, &mut packet)
                    .map_err(|_| ForeignCodecError::BadFrameSize)
            });
        let result = written.and_then(|written| {
            out.extend_from_slice(&packet[..written]);
            packetize_opus_for_mlow(out).map_err(|_| ForeignCodecError::InvalidPayload)
        });
        if result.is_err() {
            out.clear();
        }
        self.packet = packet;
        result
    }
}

/// One fresh codec per stream: Opus carries inter-frame state, so group participants never share.
pub struct OpusCodecs;

impl ForeignAudioCodecFactory for OpusCodecs {
    fn create(&self) -> Option<Box<dyn ForeignAudioCodec>> {
        OpusCodec::new().map(|codec| Box::new(codec) as Box<dyn ForeignAudioCodec>)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(frame: usize) -> Vec<i16> {
        (0..FRAME_SAMPLES)
            .map(|i| {
                let t = (frame * FRAME_SAMPLES + i) as f32 / 16_000.0;
                ((t * 440.0 * std::f32::consts::TAU).sin() * 8_000.0) as i16
            })
            .collect()
    }

    #[test]
    fn a_60ms_frame_round_trips_and_conceals_to_the_requested_length() {
        let mut codec = OpusCodecs.create().expect("a codec");
        let mut packet = Vec::new();
        let mut pcm = Vec::new();
        for frame in 0..5 {
            packet.clear();
            codec.encode(&tone(frame), &mut packet).expect("encodes");
            assert!(!packet.is_empty() && packet.len() <= MAX_PACKET_BYTES);
            pcm.clear();
            codec.decode(&packet, &mut pcm).expect("decodes");
            assert_eq!(pcm.len(), FRAME_SAMPLES);
        }
        // Past the codec delay the decoded tone carries energy.
        let energy: f64 = pcm.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>() / pcm.len() as f64;
        assert!(energy.sqrt() > 1_000.0, "rms {}", energy.sqrt());

        let mut concealed = vec![7];
        codec.conceal(333, &mut concealed);
        assert_eq!(concealed.len(), 334);
        assert_eq!(concealed[0], 7);
    }

    #[test]
    fn the_escape_is_sent_in_opus_mode_only_and_decodes_back() {
        let mut codec = OpusCodecs.create().expect("a codec");
        let mut packet = Vec::new();
        assert!(codec.encode_escape(&tone(0), &mut packet).is_err());
        assert!(packet.is_empty());

        set_audio_mode(AudioMode::Opus);
        let mut pcm = Vec::new();
        for frame in 0..5 {
            packet.clear();
            codec
                .encode_escape(&tone(frame), &mut packet)
                .expect("encodes");
            assert!(wacore::voip::audio::is_mlow_embedded_opus(&packet));
            wacore::voip::depacketize_opus_from_mlow(&mut packet).expect("an escape");
            pcm.clear();
            codec.decode(&packet, &mut pcm).expect("decodes");
        }
        set_audio_mode(AudioMode::Voice);
        let energy: f64 = pcm.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>() / pcm.len() as f64;
        assert!(energy.sqrt() > 4_000.0, "rms {}", energy.sqrt());
    }

    #[test]
    fn bad_input_is_a_typed_refusal() {
        let mut codec = OpusCodecs.create().expect("a codec");
        let mut out = Vec::new();
        assert_eq!(
            codec.encode(&[0; 10], &mut Vec::new()),
            Err(ForeignCodecError::BadFrameSize)
        );
        assert_eq!(
            codec.decode(&[0xff, 0xff, 0xff], &mut out),
            Err(ForeignCodecError::InvalidPayload)
        );
    }
}
