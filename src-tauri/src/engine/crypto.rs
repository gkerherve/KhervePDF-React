// KhervePDF-React — kPDF, a PDF viewer and editor (Rust + React).
// Copyright (C) 2026 Gwilherm Kerherve. GPL-3.0-or-later: see LICENSE.

//! Certificates and the signatures made with them (CMS, RFC 5652). Nothing
//! here knows about PDFs: sign.rs puts these signatures in one.

use super::{Res, e};
use cms::builder::{SignedDataBuilder, SignerInfoBuilder, create_signing_time_attribute};
use cms::cert::CertificateChoices;
use cms::cert::IssuerAndSerialNumber;
use cms::content_info::ContentInfo;
use cms::der::asn1::{ObjectIdentifier, OctetString, SetOfVec};
use cms::der::{Decode, DecodeOwned, Encode, EncodingRules, Reader, SliceReader};
use cms::signed_data::{EncapsulatedContentInfo, SignedData, SignerIdentifier};
use cms::spki::{AlgorithmIdentifierOwned, EncodePublicKey, SubjectPublicKeyInfoOwned};
use cms::x509_cert::Certificate;
use cms::x509_cert::attr::{Attribute, AttributeValue};
use cms::x509_cert::builder::profile::BuilderProfile;
use cms::x509_cert::builder::{Builder, CertificateBuilder};
use cms::x509_cert::ext::pkix::{BasicConstraints, KeyUsage, KeyUsages};
use cms::x509_cert::ext::{Extension, ToExtension};
use cms::x509_cert::name::Name;
use cms::x509_cert::serial_number::SerialNumber;
use cms::x509_cert::time::{Time, Validity};
use p12_keystore::{KeyStore, KeyStoreEntry, Pkcs12Archive, PrivateKey, PrivateKeyChain};
use rsa::pkcs8::{DecodePrivateKey, DecodePublicKey, EncodePrivateKey};
use rsa::sha2::{Digest, Sha256, Sha384, Sha512};
use rsa::{Generate, Pkcs1v15Sign, Pss, PrivateKey as RsaPrivateKey, PublicKey as RsaPublicKey};
use sha1::Sha1;
use std::time::{Duration, SystemTime};

const DATA: ObjectIdentifier = ObjectIdentifier::new_unwrap("1.2.840.113549.1.7.1");
const SIGNED_DATA: ObjectIdentifier = ObjectIdentifier::new_unwrap("1.2.840.113549.1.7.2");
const MESSAGE_DIGEST: ObjectIdentifier = ObjectIdentifier::new_unwrap("1.2.840.113549.1.9.4");
const SIGNING_TIME: ObjectIdentifier = ObjectIdentifier::new_unwrap("1.2.840.113549.1.9.5");
const SIGNING_CERT_V2: ObjectIdentifier = ObjectIdentifier::new_unwrap("1.2.840.113549.1.9.16.2.47");
const RSA: &str = "1.2.840.113549.1.1.1";
const RSA_PSS: &str = "1.2.840.113549.1.1.10";
const EC: &str = "1.2.840.10045.2.1";

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Hash {
    Sha1,
    Sha256,
    Sha384,
    Sha512,
}

impl Hash {
    fn oid(self) -> &'static str {
        match self {
            Hash::Sha1 => "1.3.14.3.2.26",
            Hash::Sha256 => "2.16.840.1.101.3.4.2.1",
            Hash::Sha384 => "2.16.840.1.101.3.4.2.2",
            Hash::Sha512 => "2.16.840.1.101.3.4.2.3",
        }
    }

    /// By the hash's own name, or that of a signature made with it.
    fn named(oid: &str) -> Option<Hash> {
        Some(match oid {
            "1.3.14.3.2.26" | "1.2.840.113549.1.1.5" | "1.2.840.10045.4.1" => Hash::Sha1,
            "2.16.840.1.101.3.4.2.1" | "1.2.840.113549.1.1.11" | "1.2.840.10045.4.3.2" => Hash::Sha256,
            "2.16.840.1.101.3.4.2.2" | "1.2.840.113549.1.1.12" | "1.2.840.10045.4.3.3" => Hash::Sha384,
            "2.16.840.1.101.3.4.2.3" | "1.2.840.113549.1.1.13" | "1.2.840.10045.4.3.4" => Hash::Sha512,
            _ => return None,
        })
    }

    pub fn of(self, parts: &[&[u8]]) -> Vec<u8> {
        fn go<D: Digest>(parts: &[&[u8]]) -> Vec<u8> {
            let mut d = D::new();
            parts.iter().for_each(|p| d.update(p));
            d.finalize().to_vec()
        }
        match self {
            Hash::Sha1 => go::<Sha1>(parts),
            Hash::Sha256 => go::<Sha256>(parts),
            Hash::Sha384 => go::<Sha384>(parts),
            Hash::Sha512 => go::<Sha512>(parts),
        }
    }
}

fn now() -> Duration {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default()
}

/// The name a person knows a certificate by.
fn short(n: &Name) -> String {
    let text = |d: Option<cms::x509_cert::ext::pkix::name::DirectoryString>| d.map(|d| d.value().to_string()).filter(|s: &String| !s.trim().is_empty());
    text(n.common_name().ok().flatten()).or_else(|| text(n.organization().ok().flatten())).unwrap_or_else(|| n.to_string())
}

enum Key {
    Rsa(Box<RsaPrivateKey>),
    P256(p256::ecdsa::SigningKey),
    P384(p384::ecdsa::SigningKey),
}

/// A person's certificate and private key, from a .p12 or .pfx file.
pub struct Identity {
    key: Key,
    /// Theirs first, then those that vouch for it.
    certs: Vec<Certificate>,
}

impl Identity {
    pub fn open(bytes: &[u8], password: &str) -> Res<Identity> {
        use p12_keystore::error::Error as P12;
        let all = Pkcs12Archive::from_pkcs12(bytes, password).map_err(|x| match x {
            P12::MacError(_) | P12::UnpadError | P12::Pkcs5Error(_) => "That password does not open the certificate.".to_string(),
            P12::DerError(_) | P12::InvalidVersion | P12::UnsupportedContentType => "That file is not a certificate kPDF can sign with. It must be a .p12 or .pfx file.".into(),
            other => format!("The certificate could not be read: {other}"),
        })?;
        let certs: Vec<Certificate> = all.certs.iter().filter_map(|c| Certificate::from_der(c.cert.as_der()).ok()).collect();
        let mut kind = false;
        for k in &all.keys {
            let der = k.key.as_der();
            let (key, public) = if let Ok(r) = RsaPrivateKey::from_pkcs8_der(der) {
                let p = r.to_public_key().to_public_key_der().map_err(e)?;
                (Key::Rsa(Box::new(r)), p)
            } else if let Ok(s) = p256::SecretKey::from_pkcs8_der(der) {
                let p = s.public_key().to_public_key_der().map_err(e)?;
                (Key::P256(s.into()), p)
            } else if let Ok(s) = p384::SecretKey::from_pkcs8_der(der) {
                let p = s.public_key().to_public_key_der().map_err(e)?;
                (Key::P384(s.into()), p)
            } else {
                kind = true;
                continue;
            };
            let public = SubjectPublicKeyInfoOwned::from_der(public.as_bytes()).map_err(e)?.subject_public_key;
            let Some(at) = certs.iter().position(|c| c.tbs_certificate().subject_public_key_info().subject_public_key == public) else { continue };
            let mut certs = certs;
            certs.swap(0, at);
            return Ok(Identity { key, certs });
        }
        Err(if kind { "kPDF cannot sign with this kind of key. RSA, P-256 and P-384 work." } else { "That file has no private key with its certificate, so it cannot sign." }.into())
    }

    pub fn name(&self) -> String {
        short(self.certs[0].tbs_certificate().subject())
    }

    /// Why it must not sign today.
    pub fn refuse(&self) -> Option<String> {
        let v = self.certs[0].tbs_certificate().validity();
        let day = |t: &Time| t.to_date_time().to_string().chars().take(10).collect::<String>();
        if now() > v.not_after.to_unix_duration() {
            return Some(format!("This certificate expired on {}. Ask for a new one.", day(&v.not_after)));
        }
        (now() < v.not_before.to_unix_duration()).then(|| format!("This certificate cannot be used before {}.", day(&v.not_before)))
    }

    pub fn hash(&self) -> Hash {
        if matches!(self.key, Key::P384(_)) { Hash::Sha384 } else { Hash::Sha256 }
    }

    /// Room for the signature, generously.
    pub fn room(&self) -> usize {
        let certs: usize = self.certs.iter().filter_map(|c| c.to_der().ok()).map(|d| d.len()).sum();
        (certs + 4096).max(8192)
    }

    /// Signs what has this digest (made with `hash`).
    pub fn sign(&self, digest: &[u8]) -> Res<Vec<u8>> {
        let mine = &self.certs[0];
        let about = mine.tbs_certificate();
        let alg = AlgorithmIdentifierOwned { oid: ObjectIdentifier::new(self.hash().oid()).map_err(e)?, parameters: None };
        let what = EncapsulatedContentInfo { econtent_type: DATA, econtent: None };
        let who = SignerIdentifier::IssuerAndSerialNumber(IssuerAndSerialNumber { issuer: about.issuer().clone(), serial_number: about.serial_number().clone() });
        let mut info = SignerInfoBuilder::new(who, alg.clone(), &what, Some(digest)).map_err(e)?;
        info.add_signed_attribute(create_signing_time_attribute().map_err(e)?).map_err(e)?;
        // Which certificate signed, so none can be put in its place:
        // SigningCertificateV2 { { { SHA-256 of the certificate } } }.
        let mut v = vec![0x30, 0x26, 0x30, 0x24, 0x30, 0x22, 0x04, 0x20];
        v.extend(Hash::Sha256.of(&[&mine.to_der().map_err(e)?]));
        let mut values = SetOfVec::new();
        values.insert(AttributeValue::from_der(&v).map_err(e)?).map_err(e)?;
        info.add_signed_attribute(Attribute { oid: SIGNING_CERT_V2, values }).map_err(e)?;

        let mut b = SignedDataBuilder::new(&what);
        b.add_digest_algorithm(alg).map_err(e)?;
        for c in &self.certs {
            b.add_certificate(CertificateChoices::Certificate(c.clone())).map_err(e)?;
        }
        match &self.key {
            Key::Rsa(k) => b.add_signer_info::<_, rsa::pkcs1v15::Signature>(info, &rsa::pkcs1v15::SigningKey::<Sha256>::new((**k).clone())),
            Key::P256(k) => b.add_signer_info::<_, p256::ecdsa::DerSignature>(info, k),
            Key::P384(k) => b.add_signer_info::<_, p384::ecdsa::DerSignature>(info, k),
        }
        .map_err(e)?;
        b.build().map_err(e)?.to_der().map_err(e)
    }
}

struct SelfMade(Name);
impl BuilderProfile for SelfMade {
    fn get_issuer(&self, subject: &Name) -> Name {
        subject.clone()
    }
    fn get_subject(&self) -> Name {
        self.0.clone()
    }
    fn build_extensions(
        &self,
        _: cms::spki::SubjectPublicKeyInfoRef<'_>,
        _: cms::spki::SubjectPublicKeyInfoRef<'_>,
        tbs: &cms::x509_cert::TbsCertificate,
    ) -> cms::x509_cert::builder::Result<Vec<Extension>> {
        let mut all = Vec::new();
        all.push(BasicConstraints { ca: false, path_len_constraint: None }.to_extension(tbs.subject(), &all)?);
        all.push(KeyUsage(KeyUsages::DigitalSignature | KeyUsages::NonRepudiation).to_extension(tbs.subject(), &all)?);
        Ok(all)
    }
}

/// A certificate nobody vouches for, good for five years, as a .p12 file.
pub fn make(name: &str, organisation: &str, password: &str) -> Res<Vec<u8>> {
    let (name, organisation) = (name.trim(), organisation.trim());
    if name.is_empty() {
        return Err("Write your name.".into());
    }
    if name.chars().count() > 64 || organisation.chars().count() > 64 {
        return Err("A name can have 64 characters at most.".into());
    }
    if password.is_empty() {
        return Err("Choose a password: it keeps others from signing as you.".into());
    }
    let safe = |s: &str| s.chars().filter(|c| !c.is_control()).fold(String::new(), |mut o, c| {
        if ",+\"\\<>;=#".contains(c) {
            o.push('\\');
        }
        o.push(c);
        o
    });
    let mut subject = format!("CN={}", safe(name));
    if !organisation.is_empty() {
        subject.push_str(&format!(",O={}", safe(organisation)));
    }
    let subject: Name = subject.parse().map_err(e)?;
    let key = RsaPrivateKey::generate();
    let public = SubjectPublicKeyInfoOwned::from_der(key.to_public_key().to_public_key_der().map_err(e)?.as_bytes()).map_err(e)?;
    let mut serial = [0u8; 16];
    getrandom::fill(&mut serial).map_err(e)?;
    serial[0] = serial[0] & 0x7f | 0x40;
    let valid = Validity::from_now(Duration::from_secs(5 * 365 * 86400 + 86400)).map_err(e)?;
    let b = CertificateBuilder::new(SelfMade(subject), SerialNumber::new(&serial).map_err(e)?, valid, public).map_err(e)?;
    let signer = rsa::pkcs1v15::SigningKey::<Sha256>::new(key.clone());
    let cert = b.build::<_, rsa::pkcs1v15::Signature>(&signer).map_err(e)?.to_der().map_err(e)?;
    let chain = PrivateKeyChain::new(
        &serial[..],
        PrivateKey::from_der(key.to_pkcs8_der().map_err(e)?.as_bytes()).map_err(e)?,
        [p12_keystore::Certificate::from_der(&cert).map_err(e)?],
    );
    let mut store = KeyStore::new();
    store.add_entry(name, KeyStoreEntry::PrivateKeyChain(chain));
    store.writer(password).encryption_iterations(200_000).mac_iterations(200_000).write().map_err(e)
}

/// What a signature says, and whether it holds.
#[derive(Default, Debug)]
pub struct Checked {
    /// None: made in a way kPDF cannot check.
    pub holds: Option<bool>,
    pub name: String,
    pub issuer: String,
    pub self_made: bool,
    /// Seconds since 1970, by the signer's own clock.
    pub when: Option<u64>,
    pub from: u64,
    pub until: u64,
}

/// The first value in `der`, whatever comes after it (a PDF pads with zeros).
fn first<T: DecodeOwned>(der: &[u8]) -> Option<T> {
    [EncodingRules::Der, EncodingRules::Ber].into_iter().find_map(|r| SliceReader::new_with_encoding_rules(der, r).ok()?.decode().ok())
}

/// The salt's length in RSASSA-PSS-params (RFC 4055), if `hash` is the hash
/// throughout. The rsa crate's own reader stops at 255 bytes; some signers
/// use as much salt as fits.
fn pss_salt(der: &[u8], hash: Hash) -> Option<usize> {
    fn parts(mut r: SliceReader<'_>) -> Option<Vec<(u8, &[u8])>> {
        let mut out = Vec::new();
        while !r.is_finished() {
            let all = r.tlv_bytes().ok()?;
            let v = cms::der::AnyRef::from_der(all).ok()?;
            out.push((all[0], v.value()));
        }
        Some(out)
    }
    let split = |b| SliceReader::new(b).ok().and_then(parts);
    let inner = |v: &[u8]| -> Option<String> { Some(AlgorithmIdentifierOwned::from_der(v).ok()?.oid.to_string()) };
    let (mut digest, mut mask, mut salt) = (Hash::Sha1.oid().to_string(), Hash::Sha1.oid().to_string(), 20);
    for (tag, v) in split(split(der)?.first()?.1)? {
        match tag {
            0xa0 => digest = inner(v)?,
            0xa1 => mask = AlgorithmIdentifierOwned::from_der(v).ok()?.parameters.and_then(|p| inner(&p.to_der().ok()?))?,
            0xa2 => salt = split(v)?.first()?.1.iter().fold(0usize, |n, b| n.saturating_mul(256) + *b as usize),
            _ => {}
        }
    }
    (digest == hash.oid() && mask == hash.oid() && salt < 2048).then_some(salt)
}

fn verify(spki: &SubjectPublicKeyInfoOwned, alg: &AlgorithmIdentifierOwned, hash: Hash, digest: &[u8], sig: &[u8]) -> Option<bool> {
    let der = spki.to_der().ok()?;
    let kind = spki.algorithm.oid.to_string();
    if kind == RSA || kind == RSA_PSS {
        let key = RsaPublicKey::from_public_key_der(&der).ok()?;
        if alg.oid.to_string() == RSA_PSS {
            // Its hash, the hash of its mask and the length of its salt.
            let given = alg.parameters.as_ref()?.to_der().ok()?;
            let salt = pss_salt(&given, hash)?;
            return Some(match hash {
                Hash::Sha1 => key.verify(Pss::<Sha1>::new_with_salt(salt), digest, sig),
                Hash::Sha256 => key.verify(Pss::<Sha256>::new_with_salt(salt), digest, sig),
                Hash::Sha384 => key.verify(Pss::<Sha384>::new_with_salt(salt), digest, sig),
                Hash::Sha512 => key.verify(Pss::<Sha512>::new_with_salt(salt), digest, sig),
            }.is_ok());
        }
        let how = match hash {
            Hash::Sha1 => Pkcs1v15Sign::new::<Sha1>(),
            Hash::Sha256 => Pkcs1v15Sign::new::<Sha256>(),
            Hash::Sha384 => Pkcs1v15Sign::new::<Sha384>(),
            Hash::Sha512 => Pkcs1v15Sign::new::<Sha512>(),
        };
        return Some(key.verify(how, digest, sig).is_ok());
    }
    if kind != EC {
        return None;
    }
    use p256::ecdsa::signature::hazmat::PrehashVerifier;
    if let Ok(k) = p256::ecdsa::VerifyingKey::from_public_key_der(&der) {
        return Some(p256::ecdsa::DerSignature::from_bytes(sig).is_ok_and(|s| k.verify_prehash(digest, &s).is_ok()));
    }
    let k = p384::ecdsa::VerifyingKey::from_public_key_der(&der).ok()?;
    Some(p384::ecdsa::DerSignature::from_bytes(sig).is_ok_and(|s| k.verify_prehash(digest, &s).is_ok()))
}

/// Checks a CMS signature over `parts`. `inside` is for the old kind that
/// signs the SHA-1 of the document, kept within the signature.
pub fn check(cms: &[u8], parts: &[&[u8]], inside: bool) -> Checked {
    let mut out = Checked::default();
    let _ = look(cms, parts, inside, &mut out);
    out
}

fn look(cms: &[u8], parts: &[&[u8]], inside: bool, out: &mut Checked) -> Option<()> {
    let info: ContentInfo = first(cms)?;
    if info.content_type != SIGNED_DATA {
        return None;
    }
    let data: SignedData = first(&info.content.to_der().ok()?)?;
    let signer = data.signer_infos.0.iter().next()?;
    let certs: Vec<&Certificate> = data.certificates.as_ref()?.0.iter().filter_map(|c| if let CertificateChoices::Certificate(c) = c { Some(c) } else { None }).collect();
    let cert = match &signer.sid {
        SignerIdentifier::IssuerAndSerialNumber(i) => certs.iter().find(|c| c.tbs_certificate().issuer() == &i.issuer && c.tbs_certificate().serial_number() == &i.serial_number),
        SignerIdentifier::SubjectKeyIdentifier(k) => certs.iter().find(|c| {
            matches!(c.tbs_certificate().get_extension::<cms::x509_cert::ext::pkix::SubjectKeyIdentifier>(), Ok(Some((_, id))) if id == *k)
        }),
    }?;
    let about = cert.tbs_certificate();
    out.name = short(about.subject());
    out.issuer = short(about.issuer());
    out.self_made = about.subject() == about.issuer();
    out.from = about.validity().not_before.to_unix_duration().as_secs();
    out.until = about.validity().not_after.to_unix_duration().as_secs();

    let hash = Hash::named(&signer.digest_alg.oid.to_string())?;
    let mut content = hash.of(parts);
    if inside {
        let kept: OctetString = first(&data.encap_content_info.econtent.as_ref()?.to_der().ok()?)?;
        if kept.as_bytes() != Hash::Sha1.of(parts) {
            out.holds = Some(false);
            return None;
        }
        content = hash.of(&[kept.as_bytes()]);
    }
    let sig_hash = Hash::named(&signer.signature_algorithm.oid.to_string()).unwrap_or(hash);
    let signed = match &signer.signed_attrs {
        None if sig_hash == hash => content,
        None => return None,
        Some(attrs) => {
            let one = |oid| attrs.iter().find(|a| a.oid == oid).and_then(|a| a.values.iter().next());
            out.when = one(SIGNING_TIME).and_then(|v| Time::from_der(&v.to_der().ok()?).ok()).map(|t| t.to_unix_duration().as_secs());
            let said: Option<OctetString> = one(MESSAGE_DIGEST).and_then(|v| first(&v.to_der().ok()?));
            if said?.as_bytes() != content {
                out.holds = Some(false);
                return None;
            }
            sig_hash.of(&[&attrs.to_der().ok()?])
        }
    };
    out.holds = verify(about.subject_public_key_info(), &signer.signature_algorithm, sig_hash, &signed, signer.signature.as_bytes());
    Some(())
}
