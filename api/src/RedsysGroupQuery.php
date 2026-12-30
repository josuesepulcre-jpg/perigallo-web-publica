<?php
declare(strict_types=1);

namespace Perigallo\Ticketing;

use Closure;
use RuntimeException;

/** Read-only Monitor query for one Redsys order. Never retain the XML (card data). */
final class RedsysGroupQuery
{
    public function __construct(private Redsys $redsys, private ?Closure $transport = null) {}

    private function send(string $body): string
    {
        $url = env_value('REDSYS_ENV') === 'production'
            ? 'https://sis.redsys.es/apl02/services/SerClsWSConsulta'
            : 'https://sis-t.redsys.es:25443/apl02/services/SerClsWSConsulta';
        $curl = curl_init($url);
        curl_setopt_array($curl, [
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => ['Content-Type: text/xml; charset=utf-8', 'SOAPAction: "consultaOperaciones"'],
            CURLOPT_CONNECTTIMEOUT_MS => 1500, CURLOPT_TIMEOUT_MS => 3500,
            CURLOPT_RETURNTRANSFER => true, CURLOPT_FAILONERROR => true,
        ]);
        $out = curl_exec($curl);
        if (!is_string($out) || curl_getinfo($curl, CURLINFO_RESPONSE_CODE) !== 200) {
            throw new RuntimeException('redsys_monitor_unavailable');
        }
        return $out;
    }

    private static function xml(string $text): \SimpleXMLElement
    {
        if (strlen($text) > 65536 || str_contains($text, '<!')) {
            throw new RuntimeException('redsys_monitor_invalid_xml');
        }
        $xml = simplexml_load_string($text, 'SimpleXMLElement', LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);
        if ($xml === false) throw new RuntimeException('redsys_monitor_invalid_xml');
        return $xml;
    }

    /** Only return a verified final response. The caller must still check the decline code. */
    public function finalResponse(array $attempt): ?string
    {
        $order = $attempt['redsys_order'];
        $merchant = (string)env_value('REDSYS_MERCHANT_CODE');
        $terminal = (int)$this->redsys->terminal();
        if (!preg_match('/^[0-9]{12}$/D', $order) || !ctype_digit($merchant) || !$terminal ||
            !in_array($attempt['environment'], ['test','production'], true) ||
            $attempt['environment'] !== env_value('REDSYS_ENV') ||
            $attempt['signature_version'] !== 'HMAC_SHA256_V1' ||
            env_value('REDSYS_SIGNATURE_VERSION','HMAC_SHA256_V1') !== 'HMAC_SHA256_V1' ||
            env_value('REDSYS_TRANSACTION_TYPE','0') !== '0') {
            throw new RuntimeException('redsys_monitor_configuration');
        }
        $version = '<Version Ds_Version="0.0"><Message><Monitor><Ds_MerchantCode>'.$merchant.'</Ds_MerchantCode>'
            .'<Ds_Terminal>'.$terminal.'</Ds_Terminal><Ds_Order>'.$order.'</Ds_Order></Monitor></Message></Version>';
        $request = '<Messages>'.$version.'<Signature>'.$this->redsys->sign($version,$order)
            .'</Signature><SignatureVersion>HMAC_SHA256_V1</SignatureVersion></Messages>';
        $body = '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:web="http://webservices.apl02.redsys.es">'
            .'<soapenv:Body><web:consultaOperaciones><cadenaXML>'.htmlspecialchars($request,ENT_XML1)
            .'</cadenaXML></web:consultaOperaciones></soapenv:Body></soapenv:Envelope>';
        $soap = self::xml($this->transport ? ($this->transport)($body) : $this->send($body));
        $nodes = $soap->xpath('//*[local-name()="consultaOperacionesReturn"]');
        if (count($nodes) !== 1) throw new RuntimeException('redsys_monitor_invalid_envelope');
        $raw = (string)$nodes[0];
        $messages = self::xml($raw);
        // Verify the exact bytes, then read fields only from the signed block.
        if ($messages->getName() !== 'Messages' || count($messages->Version) !== 1 ||
            count($messages->Signature) !== 1 || isset($messages->ErrorMsg) ||
            (isset($messages->SignatureVersion) && (string)$messages->SignatureVersion !== 'HMAC_SHA256_V1') ||
            !preg_match('~<Version Ds_Version="0\.0">.*?</Version>~s', $raw, $signed) ||
            !$this->redsys->validateSignature($signed[0], (string)$messages->Signature, $order)) {
            throw new RuntimeException('redsys_monitor_unverified');
        }
        $block = self::xml($signed[0]);
        if (count($block) !== 1 || count($block->Message) !== 1 ||
            count($block->Message->children()) !== 1 || count($block->Message->Response) !== 1) return null;
        $r = $block->Message->Response;
        foreach (['Ds_Order'=>$order, 'Ds_MerchantCode'=>$merchant, 'Ds_TransactionType'=>'0',
                  'Ds_Currency'=>$attempt['currency']] as $key=>$expected) {
            if (count($r->$key) !== 1 || (string)$r->$key !== $expected) return null;
        }
        foreach (['Ds_Amount'=>(int)$attempt['amount_cents'], 'Ds_Terminal'=>$terminal] as $key=>$expected) {
            if (count($r->$key) !== 1 || !ctype_digit((string)$r->$key) || (int)(string)$r->$key !== $expected) return null;
        }
        if (count($r->Ds_State) !== 1 || (string)$r->Ds_State !== 'F' ||
            count($r->Ds_Response) !== 1 || !preg_match('/^[0-9]{3,4}$/D', (string)$r->Ds_Response) ||
            isset($r->Ds_ErrorCode) || trim((string)$r->Ds_AuthorisationCode) !== '' ||
            count($r->Ds_PermiteReintento) > 1 ||
            !in_array(strtoupper(trim((string)$r->Ds_PermiteReintento)), ['', 'N', 'NO', '0', 'FALSE'], true)) return null;
        return str_pad((string)$r->Ds_Response, 4, '0', STR_PAD_LEFT);
    }
}
