$ErrorActionPreference = 'Stop'
$envLines = Get-Content .env
$url = ($envLines | Where-Object { $_ -match '^VITE_SUPABASE_URL=' }) -replace '.*=', ''
$key = ($envLines | Where-Object { $_ -match '^VITE_SUPABASE_ANON_KEY=' }) -replace '.*=', ''

function Rpc($fn, $obj) {
  $h = @{ apikey = $key; Authorization = "Bearer $key" }
  try {
    $resp = Invoke-WebRequest -UseBasicParsing -Uri "$url/rest/v1/rpc/$fn" -Method Post -Headers $h -ContentType 'application/json' -Body ($obj | ConvertTo-Json)
    return $resp.Content
  } catch {
    return "HTTP-ERR: " + $_.Exception.Message + " | " + $_.ErrorDetails.Message
  }
}

Write-Output ("norm(1973)  -> " + (Rpc 'normalize_arabic_answer' @{ p_text = '1973' }))
Write-Output ("norm(1973ar) -> " + (Rpc 'normalize_arabic_answer' @{ p_text = [char]0x0661 + [char]0x0662 }))
Write-Output ("num match    -> " + (Rpc 'check_exam_answer_matches' @{ p_given = [char]0x0661 + [char]0x0662; p_correct = '12'; p_qtype = 'fill_blank' }))
Write-Output ("num match MC -> " + (Rpc 'check_exam_answer_matches' @{ p_given = [char]0x0661 + [char]0x0662; p_correct = '12'; p_qtype = 'multiple_choice' }))
Write-Output ("pipe alt     -> " + (Rpc 'check_exam_answer_matches' @{ p_given = 'a'; p_correct = 'a|b'; p_qtype = 'fill_blank' }))
Write-Output ("comma alt    -> " + (Rpc 'check_exam_answer_matches' @{ p_given = 'b'; p_correct = 'a,b'; p_qtype = 'fill_blank' }))
